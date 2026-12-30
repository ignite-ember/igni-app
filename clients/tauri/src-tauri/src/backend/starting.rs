//! The backend between its spawn and its ready line.
//!
//! That takes seconds, and minutes on a slow first import. Closing the app
//! meanwhile used to leave the child running: nobody held it yet, and its
//! own parent watchdog starts only late in its startup.

use std::process::Child;
use std::sync::{Mutex, MutexGuard};

use crate::error::ShellError;

#[derive(Default)]
pub(crate) struct StartingBackend {
    state: Mutex<State>,
}

#[derive(Default)]
struct State {
    child: Option<Child>,
    /// The app is exiting: nothing may be spawned from here on.
    closing: bool,
}

impl StartingBackend {
    /// Spawn through `launch` and hold the child. The lock is held across
    /// the spawn, so an exit sees either no child to come or this one.
    pub fn launch<T>(
        &self,
        launch: impl FnOnce() -> Result<(Child, T), ShellError>,
    ) -> Result<T, ShellError> {
        let mut state = self.lock();
        if state.closing {
            return Err(ShellError::Closing);
        }
        let (child, rest) = launch()?;
        state.child = Some(child);
        Ok(rest)
    }

    /// The child is ready: hand it to `own`, its next owner, under the
    /// same lock. `Err` when an exit has already stopped it.
    pub fn finish<T>(&self, own: impl FnOnce(Child) -> T) -> Result<T, ShellError> {
        let mut state = self.lock();
        let child = state.child.take().ok_or(ShellError::Closing)?;
        Ok(own(child))
    }

    /// Let go of a child whose startup failed.
    pub fn abandon(&self) -> Option<Child> {
        self.lock().child.take()
    }

    /// The app is exiting: refuse any later spawn, and hand over the child
    /// that is still starting, if there is one, to be stopped.
    pub fn close(&self) -> Option<Child> {
        let mut state = self.lock();
        state.closing = true;
        state.child.take()
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }
}
