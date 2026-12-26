//! The files a config names. A page has no disk, so there are only those it was given.

use crate::plan::compile::Sources;
use std::collections::BTreeMap;
use std::io;
use std::path::Path;

#[derive(Default)]
pub(crate) struct Includes(pub BTreeMap<String, String>);

/// The error of a file that was not given. No message of the operating system has a NUL, so a
/// diagnostic that quotes this one is told apart from upstreamer's own.
pub(crate) const ABSENT: &str = "\0absent";

impl Includes {
    pub fn get(&self, path: &Path) -> Option<&str> {
        self.0.get(path.to_str()?).map(String::as_str)
    }
}

impl Sources for Includes {
    fn read(&self, path: &Path) -> io::Result<Vec<u8>> {
        match self.get(path) {
            Some(text) => Ok(text.as_bytes().to_vec()),
            None => Err(io::Error::other(ABSENT)),
        }
    }

    /// As `check` has none: it says so in a warning.
    fn without_secrets(&self) -> bool {
        true
    }
}
