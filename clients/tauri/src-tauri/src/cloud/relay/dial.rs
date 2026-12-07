//! Dialling the gateway: TCP (through the environment's proxy when one
//! applies), TLS with the platform's roots, then the WebSocket upgrade to
//! `/v1/connect` with `Authorization: Bearer <session>`, offering
//! `igni.v1, igni.queue.v1`.
//!
//! - **The queue (contract §C4).** Offering `igni.queue.v1` asks a gateway
//!   that queues wakes (Fleet 0.1.17) to hold the socket while the wake
//!   waits for room, up to the organisation's longest wait (15 minutes by
//!   default), and to say where it is in line with `queued` frames
//!   ([`super::frames`]) instead of closing 1013 after 20 s. The gateway
//!   still selects `igni.v1`; an older one ignores the extra protocol.
//! - **A 503 `busy` that queued.** A 503 whose body carries the `queue`
//!   object only a queueing gateway sends is [`DialError::Busy`], and its
//!   `Retry-After` is the least the relay waits before the next dial. Any
//!   other 503 reads as unreachable, as it always has.
//!
//! The bearer goes in the header, not the `igni.bearer.<t>` subprotocol a
//! browser would have to use, because Rust can set headers. No `Origin`
//! is sent: the relay is a program, and the gateway's allow-list applies
//! to browsers. The window's `traceparent` for the action that caused the
//! dial goes along when there is one ([`crate::cloud::trace`]).

use std::time::Duration;

use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::net::TcpStream;
use tokio_rustls::TlsConnector;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::HeaderValue;
use tokio_tungstenite::tungstenite::Error as WsError;
use tokio_tungstenite::WebSocketStream;

use crate::cloud::gateway::GatewayUrl;
use crate::cloud::net::CloudHttp;
use crate::cloud::session::Session;
use crate::cloud::state::Unreachable;
use crate::cloud::trace::TraceContext;

use super::door::SUBPROTOCOL;

/// The subprotocol that makes this connection queue-capable (§C4.1).
pub(crate) const QUEUE_SUBPROTOCOL: &str = "igni.queue.v1";
/// The longest `Retry-After` the relay honours: the contract's gateway
/// sends at most 60 s, and a broken header must not stall the app.
pub(crate) const RETRY_AFTER_MAX: Duration = Duration::from_secs(60);
/// The wait a queueing gateway means when it sends no `Retry-After`.
pub(crate) const RETRY_AFTER_DEFAULT: Duration = Duration::from_secs(5);

/// How long the TCP connect (and a proxy's CONNECT) may take.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
/// How long TLS and the upgrade may take. The gateway answers the upgrade
/// at once and only then wakes the VM, so this is not the wake time.
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(20);

/// Any byte stream the upgrade can run over: plain TCP or TLS on it.
pub(crate) trait Io: AsyncRead + AsyncWrite + Unpin + Send {}
impl<T: AsyncRead + AsyncWrite + Unpin + Send> Io for T {}

/// A connection to the cloud igni, through the gateway.
pub(crate) type UpstreamSocket = WebSocketStream<Box<dyn Io>>;

/// Why a dial did not reach the cloud igni.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum DialError {
    /// 401: the desktop's session expired or was revoked.
    Unauthorized,
    Unreachable(Unreachable),
    /// Refused at the upgrade with a reason (403).
    Refused(String),
    /// 503 `busy` from a gateway that had queued the wake (§C4.4): no room
    /// yet; the next dial waits at least `retry_after`.
    Busy { retry_after: Duration },
}

/// The `Retry-After` of an answer in seconds, at most [`RETRY_AFTER_MAX`];
/// [`RETRY_AFTER_DEFAULT`] when absent or not a number of seconds.
pub(crate) fn retry_after(header: Option<&str>) -> Duration {
    header
        .and_then(|v| v.trim().parse::<u64>().ok())
        .map(|s| Duration::from_secs(s).min(RETRY_AFTER_MAX))
        .unwrap_or(RETRY_AFTER_DEFAULT)
}

/// Whether a 503 body is the gateway's `busy` for a wake that queued: the
/// `queue` object is what only a queueing gateway sends (§C4.4), so an
/// older gateway's 503 keeps today's meaning.
pub(crate) fn busy_that_queued(body: &str) -> bool {
    let Ok(parsed) = serde_json::from_str::<serde_json::Value>(body) else {
        return false;
    };
    parsed.get("error").and_then(serde_json::Value::as_str) == Some("busy") && parsed.get("queue").is_some_and(serde_json::Value::is_object)
}

fn network(why: impl std::fmt::Display) -> DialError {
    DialError::Unreachable(Unreachable::Network(why.to_string()))
}

/// What the relay offers upstream: igni's protocol, then the queue's.
fn offered_protocols() -> String {
    format!("{SUBPROTOCOL}, {QUEUE_SUBPROTOCOL}")
}

/// Open the gateway's WebSocket for `session`, in `trace` when there is one.
pub(crate) async fn dial(
    gateway: &GatewayUrl,
    session: &Session,
    http: &CloudHttp,
    trace: Option<&TraceContext>,
) -> Result<UpstreamSocket, DialError> {
    let tcp = tokio::time::timeout(CONNECT_TIMEOUT, connect_tcp(gateway, http))
        .await
        .map_err(|_| network("connect timed out"))??;
    let io: Box<dyn Io> = if gateway.tls() {
        Box::new(tokio::time::timeout(HANDSHAKE_TIMEOUT, tls(gateway, tcp, http)).await.map_err(|_| network("TLS timed out"))??)
    } else {
        Box::new(tcp)
    };
    let mut request = gateway.connect_url(false).into_client_request().map_err(network)?;
    let headers = request.headers_mut();
    headers.insert("authorization", HeaderValue::from_str(&session.token.bearer()).map_err(|_| DialError::Unauthorized)?);
    headers.insert("sec-websocket-protocol", HeaderValue::from_str(&offered_protocols()).map_err(network)?);
    for (name, value) in trace.map(TraceContext::headers).unwrap_or_default() {
        if let Ok(value) = HeaderValue::from_str(value) {
            headers.insert(name, value);
        }
    }
    match tokio::time::timeout(HANDSHAKE_TIMEOUT, tokio_tungstenite::client_async(request, io)).await {
        Err(_) => Err(network("upgrade timed out")),
        Ok(Ok((socket, _))) => Ok(socket),
        Ok(Err(e)) => Err(classify(e)),
    }
}

/// Read a failed upgrade.
pub(crate) fn classify(error: WsError) -> DialError {
    match error {
        WsError::Http(response) => {
            let status = response.status().as_u16();
            let body = response
                .body()
                .as_ref()
                .map(|b| String::from_utf8_lossy(b).into_owned())
                .unwrap_or_default();
            match status {
                401 => DialError::Unauthorized,
                // `not_a_person` (§15.2) cannot happen for a desktop session;
                // if it does, it is a refusal like any other.
                403 => DialError::Refused(refusal_reason(&body)),
                503 if busy_that_queued(&body) => DialError::Busy {
                    retry_after: retry_after(response.headers().get("retry-after").and_then(|v| v.to_str().ok())),
                },
                503 => network("the gateway is unavailable (503)"),
                other => network(format!("the gateway answered {other}")),
            }
        }
        WsError::Io(e) => network(e),
        other => network(other),
    }
}

/// The reason in a 403's body: `{"reason": …}`, `{"error": …}`, or text.
fn refusal_reason(body: &str) -> String {
    let parsed = serde_json::from_str::<serde_json::Value>(body).ok();
    let reason = parsed
        .as_ref()
        .and_then(|v| v.get("reason").or_else(|| v.get("error")))
        .and_then(serde_json::Value::as_str)
        .map(str::to_string)
        .unwrap_or_else(|| body.trim().to_string());
    super::close::reason_token(&reason)
}

pub(crate) async fn connect_tcp(gateway: &GatewayUrl, http: &CloudHttp) -> Result<TcpStream, DialError> {
    match http.proxy.for_host(gateway.host(), gateway.tls()) {
        None => TcpStream::connect((gateway.host(), gateway.port())).await.map_err(network),
        Some(through) => {
            let stream = TcpStream::connect((through.host.as_str(), through.port)).await.map_err(network)?;
            tunnel(stream, &gateway.authority()).await
        }
    }
}

/// `CONNECT authority` through an HTTP proxy; the stream then carries
/// TLS end to end, so the proxy sees the host and nothing else.
pub(crate) async fn tunnel(mut stream: TcpStream, authority: &str) -> Result<TcpStream, DialError> {
    stream
        .write_all(format!("CONNECT {authority} HTTP/1.1\r\nHost: {authority}\r\n\r\n").as_bytes())
        .await
        .map_err(network)?;
    let mut reader = BufReader::new(stream);
    let mut status = String::new();
    reader.read_line(&mut status).await.map_err(network)?;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).await.map_err(network)? == 0 || line == "\r\n" || line == "\n" {
            break;
        }
    }
    let ok = status.split_whitespace().nth(1) == Some("200");
    if !ok {
        return Err(network(format!("the proxy refused the tunnel ({})", status.trim())));
    }
    Ok(reader.into_inner())
}

pub(crate) async fn tls(
    gateway: &GatewayUrl,
    tcp: TcpStream,
    http: &CloudHttp,
) -> Result<tokio_rustls::client::TlsStream<TcpStream>, DialError> {
    let config = http.tls.clone();
    let name = rustls::pki_types::ServerName::try_from(gateway.host().to_string())
        .map_err(|_| network("the gateway's host is not a valid name"))?;
    TlsConnector::from(config).connect(name, tcp).await.map_err(tls_error)
}

/// A TLS failure: a certificate problem is told apart, because it is the
/// one a person (or their IT) must fix and that is never bypassed.
pub(crate) fn tls_error(error: std::io::Error) -> DialError {
    let certificate = error
        .get_ref()
        .and_then(|inner| inner.downcast_ref::<rustls::Error>())
        .map(|e| matches!(e, rustls::Error::InvalidCertificate(_) | rustls::Error::NoCertificatesPresented))
        .unwrap_or(false);
    if certificate {
        DialError::Unreachable(Unreachable::Certificate(error.to_string()))
    } else {
        network(format!("TLS: {error}"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio_tungstenite::tungstenite::http::{HeaderValue, Response};

    fn http_error(status: u16, body: &str) -> WsError {
        http_error_with(status, body, None)
    }

    fn http_error_with(status: u16, body: &str, retry_after: Option<&str>) -> WsError {
        let mut response = Response::new(Some(body.as_bytes().to_vec()));
        *response.status_mut() = tokio_tungstenite::tungstenite::http::StatusCode::from_u16(status).unwrap();
        if let Some(value) = retry_after {
            response.headers_mut().insert("retry-after", HeaderValue::from_str(value).unwrap());
        }
        WsError::Http(Box::new(response))
    }

    fn fixture(name: &str) -> String {
        let path = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/data/contract").join(name);
        std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
    }

    #[test]
    fn a_503_busy_that_queued_is_busy_with_its_retry_after() {
        let queued = fixture("busy-503.example.json");
        assert_eq!(classify(http_error_with(503, &queued, Some("20"))), DialError::Busy { retry_after: Duration::from_secs(20) });
        assert_eq!(classify(http_error_with(503, &queued, None)), DialError::Busy { retry_after: Duration::from_secs(5) });
        assert_eq!(classify(http_error_with(503, &queued, Some("Wed, 21 Oct 2026 07:28:00 GMT"))), DialError::Busy { retry_after: Duration::from_secs(5) });
        assert_eq!(classify(http_error_with(503, &queued, Some("3600"))), DialError::Busy { retry_after: Duration::from_secs(60) });
        // A receiver keeps what it does not know: an extra field and an
        // unknown reason are still the queue's 503.
        let extra = queued.replacen("\"org_limit\"", "\"tenant_limit\"", 1).replacen('{', "{\"shiny\": 1, ", 1);
        assert_eq!(classify(http_error_with(503, &extra, Some("7"))), DialError::Busy { retry_after: Duration::from_secs(7) });

        // A 503 that did not queue keeps today's meaning.
        let unqueued = fixture("busy-503.unqueued.example.json");
        for body in [unqueued.as_str(), "", "<html>503</html>", r#"{"error":"busy","queue":null}"#, r#"{"error":"overloaded","queue":{}}"#] {
            assert_eq!(
                classify(http_error_with(503, body, Some("20"))),
                DialError::Unreachable(Unreachable::Network("the gateway is unavailable (503)".into())),
                "{body}"
            );
        }
    }

    #[test]
    fn a_refused_upgrade_is_read_by_status() {
        assert_eq!(classify(http_error(401, "")), DialError::Unauthorized);
        assert_eq!(classify(http_error(403, r#"{"reason":"group_local_only: moved"}"#)), DialError::Refused("group_local_only".into()));
        assert_eq!(classify(http_error(403, "inactive")), DialError::Refused("inactive".into()));
        assert_eq!(
            classify(http_error(403, r#"{"error":"not_a_person","error_description":"only a person's desktop hosts extension pages"}"#)),
            DialError::Refused("not_a_person".into())
        );
        assert!(matches!(classify(http_error(503, "")), DialError::Unreachable(Unreachable::Network(_))));
        assert!(matches!(classify(http_error(502, "")), DialError::Unreachable(Unreachable::Network(_))));
        assert!(matches!(
            classify(WsError::Io(std::io::Error::other("reset"))),
            DialError::Unreachable(Unreachable::Network(_))
        ));
    }

    #[test]
    fn a_bad_certificate_is_its_own_failure() {
        let cert = std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            rustls::Error::InvalidCertificate(rustls::CertificateError::UnknownIssuer),
        );
        assert!(matches!(tls_error(cert), DialError::Unreachable(Unreachable::Certificate(_))));
        let other = std::io::Error::new(std::io::ErrorKind::InvalidData, rustls::Error::DecryptError);
        assert!(matches!(tls_error(other), DialError::Unreachable(Unreachable::Network(_))));
        assert!(matches!(tls_error(std::io::Error::other("eof")), DialError::Unreachable(Unreachable::Network(_))));
    }

    #[tokio::test]
    async fn a_proxy_tunnel_sends_connect_and_needs_a_200() {
        use tokio::io::AsyncReadExt;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let proxy = tokio::spawn(async move {
            let (mut s, _) = listener.accept().await.unwrap();
            let mut buf = vec![0u8; 256];
            let n = s.read(&mut buf).await.unwrap();
            s.write_all(b"HTTP/1.1 200 Connection established\r\nX: y\r\n\r\n").await.unwrap();
            String::from_utf8_lossy(&buf[..n]).into_owned()
        });
        let stream = TcpStream::connect(addr).await.unwrap();
        tunnel(stream, "gw.example:443").await.unwrap();
        let sent = proxy.await.unwrap();
        assert!(sent.starts_with("CONNECT gw.example:443 HTTP/1.1\r\nHost: gw.example:443\r\n"), "{sent}");

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut s, _) = listener.accept().await.unwrap();
            let mut buf = vec![0u8; 256];
            let _ = s.read(&mut buf).await;
            let _ = s.write_all(b"HTTP/1.1 407 Proxy Authentication Required\r\n\r\n").await;
        });
        let stream = TcpStream::connect(addr).await.unwrap();
        assert!(matches!(tunnel(stream, "gw.example:443").await, Err(DialError::Unreachable(Unreachable::Network(_)))));
    }
}
