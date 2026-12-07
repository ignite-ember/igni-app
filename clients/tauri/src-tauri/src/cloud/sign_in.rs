//! The needs-sign-in banner's **Sign in**, tried again while the gateway
//! or the VM is not there yet: the gateway's `POST /v1/sign-in` that did
//! not get through (a network error, a timeout, 408, 429, 5xx — the VM
//! still waking, the gateway restarting) is tried again a few times with
//! a growing wait. igni in the VM answering `unreachable` took the session
//! and tries igni server again on its own clock: the app stops posting and
//! follows the VM's credential pushes. A refusal (401, 403, 404, 409, or
//! igni server refusing the session) is never tried again. A gateway that
//! queued the wake and still had no room (503 `busy` with `queue`) is
//! tried again too, waiting at least its `Retry-After`.

use std::time::Duration;

use serde::Serialize;

use super::discovery::{DiscoveryError, SignInAnswer};

/// How many times a sign-in is tried in all.
pub(crate) const SIGN_IN_TRIES: u32 = 4;
/// The wait before each try after the first.
const SIGN_IN_WAITS: [Duration; 3] = [Duration::from_secs(1), Duration::from_secs(3), Duration::from_secs(9)];

/// A sign-in being tried again: what every window is told meanwhile.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub(crate) struct SignInRetry {
    /// The try about to be made (2 is the first retry).
    pub attempt: u32,
    pub attempts: u32,
    pub retry_in_ms: u64,
}

/// What a sign-in that went through left the VM doing.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum SignedIn {
    /// igni in the VM holds a credential (or says so later).
    Taken,
    /// igni in the VM took the session and tries igni server again itself.
    VmRetrying(String),
}

/// Why a sign-in did not go through.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum SignInFailure {
    /// Refused: trying again would not change the answer.
    Refused(DiscoveryError),
    /// Every try failed on something that might have passed.
    GaveUp { tries: u32, last: String },
}

impl std::fmt::Display for SignInFailure {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            SignInFailure::Refused(e) => write!(f, "{e}"),
            SignInFailure::GaveUp { tries, last } => {
                write!(f, "Couldn't sign your cloud igni in after {tries} tries. {last} Press Sign in to try again.")
            }
        }
    }
}

/// Whether asking again may get another answer.
pub(crate) fn transient(error: &DiscoveryError) -> bool {
    matches!(error, DiscoveryError::Network(_) | DiscoveryError::Status(408 | 429 | 500..=599) | DiscoveryError::Busy { .. })
}

/// The least wait a failed try asks for: a queueing gateway's `Retry-After`.
fn least_wait(error: &DiscoveryError) -> Duration {
    match error {
        DiscoveryError::Busy { retry_after } => *retry_after,
        _ => Duration::ZERO,
    }
}

/// Sign in with `attempt`, trying again as the module says. `waiting` is
/// told each wait before it starts and `None` once it is over; `sleep`
/// waits.
pub(crate) fn sign_in_with_retry(
    mut attempt: impl FnMut() -> Result<SignInAnswer, DiscoveryError>,
    mut waiting: impl FnMut(Option<SignInRetry>),
    sleep: impl Fn(Duration),
) -> Result<SignedIn, SignInFailure> {
    let mut tries = 0;
    let outcome = loop {
        tries += 1;
        let last = match attempt() {
            Ok(SignInAnswer::Unreachable(message)) => break Ok(SignedIn::VmRetrying(message)),
            Ok(SignInAnswer::Refused(message)) => break Err(SignInFailure::Refused(DiscoveryError::SignInRefused(message))),
            Ok(SignInAnswer::Taken) => break Ok(SignedIn::Taken),
            Err(e) if transient(&e) => e,
            Err(e) => break Err(SignInFailure::Refused(e)),
        };
        let Some(wait) = SIGN_IN_WAITS.get(tries as usize - 1).filter(|_| tries < SIGN_IN_TRIES) else {
            break Err(SignInFailure::GaveUp { tries, last: last.to_string() });
        };
        let wait = (*wait).max(least_wait(&last));
        waiting(Some(SignInRetry { attempt: tries + 1, attempts: SIGN_IN_TRIES, retry_in_ms: wait.as_millis() as u64 }));
        sleep(wait);
    };
    if tries > 1 {
        waiting(None);
    }
    outcome
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;

    use super::*;

    fn run(answers: Vec<Result<SignInAnswer, DiscoveryError>>) -> (Result<SignedIn, SignInFailure>, usize, Vec<Option<SignInRetry>>, Vec<Duration>) {
        let answers = RefCell::new(answers.into_iter());
        let calls = RefCell::new(0);
        let told = RefCell::new(Vec::new());
        let slept = RefCell::new(Vec::new());
        let outcome = sign_in_with_retry(
            || {
                *calls.borrow_mut() += 1;
                answers.borrow_mut().next().expect("no more answers scripted")
            },
            |r| told.borrow_mut().push(r),
            |d| slept.borrow_mut().push(d),
        );
        (outcome, calls.into_inner(), told.into_inner(), slept.into_inner())
    }

    #[test]
    fn a_sign_in_that_goes_through_at_once_waits_for_nothing() {
        let (outcome, calls, told, slept) = run(vec![Ok(SignInAnswer::Taken)]);
        assert_eq!((outcome, calls), (Ok(SignedIn::Taken), 1));
        assert!(told.is_empty() && slept.is_empty());
    }

    #[test]
    fn a_vm_still_waking_or_a_gateway_that_did_not_answer_is_tried_again_until_it_takes() {
        let (outcome, calls, told, slept) = run(vec![
            Err(DiscoveryError::Status(502)),
            Err(DiscoveryError::Network("timed out".into())),
            Err(DiscoveryError::Status(504)),
            Ok(SignInAnswer::Taken),
        ]);
        assert_eq!((outcome, calls), (Ok(SignedIn::Taken), 4));
        assert_eq!(slept, vec![Duration::from_secs(1), Duration::from_secs(3), Duration::from_secs(9)]);
        assert_eq!(
            told,
            vec![
                Some(SignInRetry { attempt: 2, attempts: 4, retry_in_ms: 1000 }),
                Some(SignInRetry { attempt: 3, attempts: 4, retry_in_ms: 3000 }),
                Some(SignInRetry { attempt: 4, attempts: 4, retry_in_ms: 9000 }),
                None,
            ]
        );
    }

    #[test]
    fn every_try_failing_ends_with_an_error_the_person_can_act_on() {
        let (outcome, calls, told, _) = run(vec![
            Err(DiscoveryError::Status(503)),
            Err(DiscoveryError::Status(504)),
            Err(DiscoveryError::Status(500)),
            Err(DiscoveryError::Network("Connection Failed".into())),
        ]);
        assert_eq!(calls, 4, "bounded");
        let failure = outcome.unwrap_err();
        assert_eq!(failure, SignInFailure::GaveUp { tries: 4, last: "Can't reach igni server (Connection Failed).".into() });
        assert_eq!(
            failure.to_string(),
            "Couldn't sign your cloud igni in after 4 tries. Can't reach igni server (Connection Failed). Press Sign in to try again."
        );
        assert_eq!(told.last(), Some(&None), "the windows stop saying it is being tried again");
    }

    #[test]
    fn a_vm_that_took_the_session_and_retries_itself_is_not_posted_again() {
        let (outcome, calls, told, slept) = run(vec![
            Err(DiscoveryError::Status(502)),
            Ok(SignInAnswer::Unreachable("igni server answered 503; trying again in 5 s".into())),
        ]);
        assert_eq!(calls, 2, "the VM's own retry clock is left alone");
        assert_eq!(outcome, Ok(SignedIn::VmRetrying("igni server answered 503; trying again in 5 s".into())));
        assert_eq!(slept, vec![Duration::from_secs(1)]);
        assert_eq!(told.last(), Some(&None));
    }

    #[test]
    fn a_refusal_is_never_tried_again() {
        for refusal in [
            DiscoveryError::Unauthorized,
            DiscoveryError::Forbidden("group_local_only".into()),
            DiscoveryError::ModeForbids,
            DiscoveryError::NotSupported,
            DiscoveryError::Status(400),
            DiscoveryError::BadAnswer,
        ] {
            let (outcome, calls, told, slept) = run(vec![Err(refusal.clone())]);
            assert_eq!((outcome, calls), (Err(SignInFailure::Refused(refusal.clone())), 1), "{refusal:?}");
            assert!(told.is_empty() && slept.is_empty(), "{refusal:?}");
        }
        let (outcome, calls, _, _) = run(vec![Ok(SignInAnswer::Refused("the sign-in was refused: expired".into()))]);
        assert_eq!(calls, 1);
        assert_eq!(outcome.unwrap_err().to_string(), "igni server refused the sign-in: the sign-in was refused: expired.");
    }

    #[test]
    fn a_refusal_after_a_retry_stops_the_tries_and_clears_the_wait() {
        let (outcome, calls, told, _) =
            run(vec![Err(DiscoveryError::Status(502)), Err(DiscoveryError::Forbidden("inactive".into()))]);
        assert_eq!(calls, 2);
        assert_eq!(outcome, Err(SignInFailure::Refused(DiscoveryError::Forbidden("inactive".into()))));
        assert_eq!(told.last(), Some(&None));
    }

    #[test]
    fn a_gateway_with_no_room_is_tried_again_after_its_retry_after() {
        let busy = |s| Err(DiscoveryError::Busy { retry_after: Duration::from_secs(s) });
        let (outcome, calls, told, slept) = run(vec![busy(20), busy(2), Ok(SignInAnswer::Taken)]);
        assert_eq!((outcome, calls), (Ok(SignedIn::Taken), 3));
        assert_eq!(slept, vec![Duration::from_secs(20), Duration::from_secs(3)], "the longer of its own wait and Retry-After");
        assert_eq!(told[0], Some(SignInRetry { attempt: 2, attempts: 4, retry_in_ms: 20_000 }));

        let (outcome, _, _, _) = run(vec![busy(5), busy(5), busy(5), busy(5)]);
        assert_eq!(
            outcome.unwrap_err().to_string(),
            "Couldn't sign your cloud igni in after 4 tries. Your cloud is waiting for room. Press Sign in to try again."
        );
    }

    #[test]
    fn what_may_pass_on_a_second_try() {
        for e in [DiscoveryError::Network("x".into()), DiscoveryError::Status(408), DiscoveryError::Status(429), DiscoveryError::Status(599)] {
            assert!(transient(&e), "{e:?}");
        }
        for e in [DiscoveryError::Status(400), DiscoveryError::Status(409), DiscoveryError::Unauthorized, DiscoveryError::NoSession] {
            assert!(!transient(&e), "{e:?}");
        }
    }
}
