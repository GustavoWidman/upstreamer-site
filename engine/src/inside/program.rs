//! Child of the command line program: the texts it prints.

use super::*;

/// The line `upstreamer check` prints for a config that compiles.
pub(crate) fn check_line(report: &CheckReport) -> String {
    summary(report)
}

/// What `upstreamer convert` prints for a file of this name: the document in the other syntax,
/// or why there is none.
pub(crate) fn converted(path: &Path, bytes: &[u8]) -> Result<String, String> {
    convert_bytes(path, bytes)
}
