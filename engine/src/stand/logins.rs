//! Whether a password is right, which here is the visitor's to say: nothing is hashed. That a name
//! is one of the step's users is upstreamer's own finding.

use crate::auth::password::Hash;
use crate::play::tape;
use std::convert::Infallible;
use std::future::{Ready, ready};
use std::net::IpAddr;
use std::sync::Arc;
use zeroize::Zeroizing;

/// Whether the login is that of a user, in place of a digest of it.
#[derive(Clone, Copy)]
pub(crate) struct Digest {
    known: bool,
}

/// The logins that were right before: those of every user, if the visitor knows the password.
pub(crate) struct Remembered {
    pub right: bool,
}

impl Remembered {
    pub fn knows(&mut self, login: &Digest) -> bool {
        let right = login.known && self.right;
        if right {
            tape::right();
        }
        right
    }

    pub fn add(&mut self, _: Digest) {}
}

#[allow(dead_code)]
pub(crate) struct Login {
    pub digest: Digest,
    pub net: IpAddr,
    pub hash: Arc<Hash>,
    pub known: bool,
    pub password: Zeroizing<Vec<u8>>,
}

/// There is always room in the queue.
#[allow(dead_code)]
pub(crate) enum Asked {
    Right,
    Waits(Ready<Result<bool, Infallible>>),
    Full,
}

pub(crate) struct Logins;

pub(crate) fn logins() -> &'static Logins {
    &Logins
}

impl Logins {
    pub fn digest(&self, known: bool, _: &Hash, name: &[u8], _: &[u8]) -> Digest {
        tape::login(name, known);
        Digest { known }
    }

    /// Any user will do: no hash is made for an unknown name.
    pub fn stand_in(&self, _: &[u8], _: usize) -> usize {
        0
    }

    /// A login that is not remembered is wrong.
    pub fn ask(&self, _: Login) -> Asked {
        Asked::Waits(ready(Ok(false)))
    }
}
