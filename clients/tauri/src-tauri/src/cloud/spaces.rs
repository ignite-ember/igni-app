//! The person's spaces: their cloud machines, as igni server lists them.
//!
//! `GET /v1/me/cloud` answers `spaces`, the person's own VM first
//! (`is_default`) and then each further one, every one a machine of its
//! own with its own chats. `GET /v1/me/vm-profiles` says which profiles
//! the person's group offers for a new one and how many they may keep.
//! `POST`, `PATCH` and `DELETE /v1/me/spaces` make, rename and delete
//! them; a refusal carries a sentence for the person, which is shown as
//! igni server wrote it.
//!
//! Read as the rest of the discovery contract is: unknown fields are
//! ignored, and an entry that cannot be read is left out rather than
//! failing the list.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::discovery::{from_ureq, DiscoveryClient, DiscoveryError};
use super::session::Session;

/// One of the person's cloud machines, as every window is told it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub(crate) struct Space {
    pub id: String,
    pub name: String,
    /// The person's own VM: opened with no space named, never deleted.
    pub is_default: bool,
    /// The profile it runs on, by name; empty when igni server named none.
    pub profile: String,
    /// Why it runs on another profile than the one picked for it.
    pub profile_note: Option<String>,
}

fn text(value: Option<&Value>) -> String {
    value.and_then(Value::as_str).unwrap_or_default().to_string()
}

impl Space {
    fn parse(entry: &Value) -> Option<Space> {
        let space = Space {
            id: text(entry.get("id")),
            name: text(entry.get("name")),
            is_default: entry.get("is_default").and_then(Value::as_bool).unwrap_or(false),
            profile: text(entry.get("profile").and_then(|p| p.get("name"))),
            profile_note: Some(text(entry.get("profile_note"))).filter(|n| !n.is_empty()),
        };
        (!space.id.is_empty() && !space.name.is_empty()).then_some(space)
    }

    /// The `spaces` of a `/v1/me/cloud` answer, in igni server's order; none
    /// from a server older than spaces.
    pub fn list(spaces: Option<&Value>) -> Vec<Space> {
        spaces.and_then(Value::as_array).map(|all| all.iter().filter_map(Space::parse).collect()).unwrap_or_default()
    }
}

/// A profile a new space may run on.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct SpaceProfile {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub memory_mib: u64,
    #[serde(default)]
    pub vcpus: u64,
    #[serde(default)]
    pub docker: bool,
}

/// What `GET /v1/me/vm-profiles` offers for a new space.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
pub(crate) struct SpaceOffer {
    /// How many spaces the person may keep, their own VM included.
    pub max_spaces: u64,
    pub profiles: Vec<SpaceProfile>,
}

impl SpaceOffer {
    fn parse(body: &str) -> Result<SpaceOffer, DiscoveryError> {
        let answer: Value = serde_json::from_str(body).map_err(|_| DiscoveryError::BadAnswer)?;
        let max_spaces = answer.get("max_spaces").and_then(Value::as_u64).ok_or(DiscoveryError::BadAnswer)?;
        let profiles = answer
            .get("profiles")
            .and_then(Value::as_array)
            .map(|all| all.iter().filter_map(|p| serde_json::from_value(p.clone()).ok()).collect())
            .unwrap_or_default();
        Ok(SpaceOffer { max_spaces, profiles })
    }
}

/// The space calls, on the igni server the discovery client asks.
impl DiscoveryClient {
    /// `GET /v1/me/vm-profiles`.
    pub fn space_offer(&self, session: &Session) -> Result<SpaceOffer, DiscoveryError> {
        SpaceOffer::parse(&self.person_call("GET", "/v1/me/vm-profiles", session, None)?)
    }

    /// `POST /v1/me/spaces`: the id of the space made.
    pub fn make_space(&self, session: &Session, name: &str, profile_id: &str) -> Result<String, DiscoveryError> {
        let body = serde_json::json!({ "name": name, "profile_id": profile_id });
        let answer = self.person_call("POST", "/v1/me/spaces", session, Some(&body))?;
        let made = serde_json::from_str::<Value>(&answer).map_err(|_| DiscoveryError::BadAnswer)?;
        Space::parse(&made).map(|space| space.id).ok_or(DiscoveryError::BadAnswer)
    }

    /// `PATCH /v1/me/spaces/{id}` with a new name.
    pub fn rename_space(&self, session: &Session, id: &str, name: &str) -> Result<(), DiscoveryError> {
        self.person_call("PATCH", &Self::space_route(id), session, Some(&serde_json::json!({ "name": name }))).map(|_| ())
    }

    /// `DELETE /v1/me/spaces/{id}`: its machine is erased.
    pub fn delete_space(&self, session: &Session, id: &str) -> Result<(), DiscoveryError> {
        self.person_call("DELETE", &Self::space_route(id), session, None).map(|_| ())
    }

    fn space_route(id: &str) -> String {
        format!("/v1/me/spaces/{}", crate::backend::percent_encode(id))
    }
}

/// The sentence of a refusal about spaces, `{"error": …, "detail": "…"}`:
/// the person's to read as it is.
fn refusal_sentence(body: &str) -> Option<String> {
    let parsed = serde_json::from_str::<Value>(body).ok()?;
    parsed.get("error").and_then(Value::as_str)?;
    Some(text(parsed.get("detail"))).filter(|sentence| !sentence.is_empty())
}

/// Why a space call failed: igni server's own sentence where it gave one,
/// and otherwise what any call to it reads as.
pub(super) fn refused_change(error: ureq::Error) -> DiscoveryError {
    match error {
        ureq::Error::Status(status @ (404 | 409), response) => match refusal_sentence(&response.into_string().unwrap_or_default()) {
            Some(sentence) => DiscoveryError::Told(sentence),
            None if status == 404 => DiscoveryError::NotSupported,
            None => DiscoveryError::Status(status),
        },
        ureq::Error::Status(422, _) => DiscoveryError::Told("igni server did not accept that name.".into()),
        other => from_ureq(other),
    }
}

#[cfg(test)]
mod tests {
    use super::super::session::tests::credentials;
    use super::super::testing::FakeHttp;
    use super::*;

    fn session() -> Session {
        Session::from_text(&credentials("https://igni.example", "o1", "p1", "SECRETSIG")).unwrap()
    }

    #[test]
    fn spaces_are_read_in_order_and_a_bad_entry_is_left_out() {
        let listed: Value = serde_json::from_str(
            r#"[{"id":"p1","name":"My space","is_default":true,"producer":"person:p1","profile":{"id":"v1","name":"Standard"},"profile_note":null},
                {"id":"s2","name":"Release work","profile":{"id":"v2","name":"Build box"},"profile_note":"Build box is no longer offered.","new_field":1},
                {"id":"s3"}, 7, {"name":"no id"}, {"id":"s4","name":"Bare"}]"#,
        )
        .unwrap();
        let spaces = Space::list(Some(&listed));
        assert_eq!(spaces.iter().map(|s| (s.id.as_str(), s.is_default, s.profile.as_str())).collect::<Vec<_>>(), vec![("p1", true, "Standard"), ("s2", false, "Build box"), ("s4", false, "")]);
        assert_eq!(spaces[0].profile_note, None);
        assert_eq!(spaces[1].profile_note.as_deref(), Some("Build box is no longer offered."));
        assert!(Space::list(None).is_empty(), "a server older than spaces");
        assert!(Space::list(Some(&Value::Null)).is_empty());
    }

    #[test]
    fn the_offer_is_asked_with_the_session_and_read() {
        let server = FakeHttp::start(vec![(
            200,
            r#"{"group":null,"max_spaces":3,"spaces":1,"profiles":[{"id":"v1","name":"Standard","is_group_profile":true,"memory_mib":2048,"vcpus":2,"docker":false},{"name":"no id"}]}"#.into(),
        )]);
        let offer = DiscoveryClient::new(&server.url()).space_offer(&session()).unwrap();
        assert_eq!(offer.max_spaces, 3);
        assert_eq!(offer.profiles, vec![SpaceProfile { id: "v1".into(), name: "Standard".into(), memory_mib: 2048, vcpus: 2, docker: false }]);
        let sent = &server.requests()[0];
        assert!(sent.starts_with("GET /v1/me/vm-profiles "), "{sent}");
        assert!(sent.to_ascii_lowercase().contains("authorization: bearer "), "{sent}");
    }

    #[test]
    fn making_renaming_and_deleting_call_igni_servers_routes() {
        let server = FakeHttp::start(vec![
            (201, r#"{"id":"s2","name":"Release work","is_default":false,"profile":{"id":"v2","name":"Build box"}}"#.into()),
            (200, r#"{"id":"s2","name":"Ship it","is_default":false}"#.into()),
            (204, String::new()),
        ]);
        let client = DiscoveryClient::new(&server.url());
        assert_eq!(client.make_space(&session(), "Release work", "v2").unwrap(), "s2");
        client.rename_space(&session(), "s2", "Ship it").unwrap();
        client.delete_space(&session(), "s2/..").unwrap();
        let sent = server.requests();
        assert!(sent[0].starts_with("POST /v1/me/spaces ") && sent[0].contains(r#""name":"Release work""#) && sent[0].contains(r#""profile_id":"v2""#), "{}", sent[0]);
        assert!(sent[1].starts_with("PATCH /v1/me/spaces/s2 ") && sent[1].ends_with(r#"{"name":"Ship it"}"#), "{}", sent[1]);
        assert!(sent[2].starts_with("DELETE /v1/me/spaces/s2%2F.. "), "{}", sent[2]);
    }

    #[test]
    fn a_refusal_is_shown_in_igni_servers_own_words() {
        let limit = "Your group lets each person keep 2 spaces, your default one included, and you have that many. Delete one to make another.";
        let server = FakeHttp::start(vec![
            (409, serde_json::json!({"error": "space_limit", "detail": limit}).to_string()),
            (404, r#"{"error":"space_not_found","detail":"You have no space by that id."}"#.into()),
            (404, r#"{"detail":"Not Found"}"#.into()),
            (422, r#"{"detail":[{"msg":"a space name may not hold control characters"}]}"#.into()),
            (401, "{}".into()),
            (500, "oops".into()),
        ]);
        let client = DiscoveryClient::new(&server.url());
        assert_eq!(client.make_space(&session(), "x", "v").unwrap_err().to_string(), limit);
        assert_eq!(client.delete_space(&session(), "s9").unwrap_err().to_string(), "You have no space by that id.");
        assert_eq!(client.space_offer(&session()).unwrap_err(), DiscoveryError::NotSupported, "a server older than spaces");
        assert_eq!(client.rename_space(&session(), "s2", "a").unwrap_err().to_string(), "igni server did not accept that name.");
        assert_eq!(client.delete_space(&session(), "s2").unwrap_err(), DiscoveryError::Unauthorized);
        assert_eq!(client.delete_space(&session(), "s2").unwrap_err(), DiscoveryError::Status(500));
    }
}
