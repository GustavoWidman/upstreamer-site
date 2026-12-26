//! Diagnostics as the page shows them.

use super::file_name;
use super::positions::Positions;
use super::sources::{ABSENT, Includes};
use crate::config::Format;
use crate::plan::{Diagnostic, Severity};
use crate::play::json;
use serde_json::Value;

/// What unix says of a file that is not there.
const NOT_FOUND: &str = "No such file or directory (os error 2)";

pub(crate) fn failed(
    found: &[Diagnostic],
    text: &str,
    format: Format,
    includes: &Includes,
) -> Value {
    json!({ "ok": false, "diagnostics": diagnostics(found, text, format, includes) })
}

/// A mistake in the request to trace, not in the config.
pub(crate) fn unusable(message: &str) -> Value {
    json!({ "ok": false, "diagnostics": [own("request", message)] })
}

/// A fault of this crate: the config compiles, and the same config with its steps renamed does
/// not. Reported, because a panic would take the page with it.
pub(crate) fn broken(problem: &str) -> Value {
    let message = format!("the playground failed on a config that upstreamer accepts: {problem}");
    json!({ "ok": false, "diagnostics": [own("playground", &message)] })
}

fn own(source: &str, message: &str) -> Value {
    json!({
        "severity": "error", "source": source, "pointer": "", "place": null, "file": null,
        "message": message, "line": null, "column": null, "text": message,
    })
}

pub(crate) fn diagnostics(
    found: &[Diagnostic],
    text: &str,
    format: Format,
    includes: &Includes,
) -> Vec<Value> {
    let config = Positions::of(text, format);
    found
        .iter()
        .map(|d| {
            let fragment = d.file.as_deref().filter(|file| *file != file_name(format));
            let place = match (&d.site, &d.step) {
                (Some(site), Some(step)) => Some(format!("{site}/{step}")),
                (site, step) => site.clone().or(step.clone()),
            };
            // The step works without its users here, as it does for `check` on a machine that has
            // no such file.
            let read = |text: &str| text.replace(&format!("{ABSENT};"), &format!("{NOT_FOUND};"));
            let (text, whole) = (read(&d.message), read(&d.to_string()));
            let (message, position) = split_position(&text);
            let position = position.or_else(|| match fragment {
                None => config.start(&d.pointer),
                Some(file) => {
                    let text = includes.get(file)?;
                    Positions::of(text, Format::of(file)).start(&d.pointer)
                }
            });
            let mut out = json!({
                "severity": match d.severity {
                    Severity::Error => "error",
                    Severity::Warning => "warning",
                },
                "source": "upstreamer",
                "pointer": &d.pointer,
                "place": place,
                "file": fragment,
                "message": message,
                "line": position.map(|(line, _)| line),
                "column": position.map(|(_, column)| column),
                "text": whole,
            });
            if let Some(path) = absent(message) {
                let message = format!(
                    "this step includes {path}, a file on the machine that runs upstreamer, \
                     which a web page cannot read. The playground stops here; the config may \
                     be fine."
                );
                out["source"] = "playground".into();
                out["text"] = message.as_str().into();
                out["message"] = message.into();
            }
            out
        })
        .collect()
}

/// The path of an include nobody gave this page, from `cannot read <path>: <ABSENT>`.
fn absent(message: &str) -> Option<&str> {
    let path = message.strip_suffix(ABSENT)?.strip_suffix(": ")?;
    path.strip_prefix("cannot read ")
}

/// Takes ` (line L, column C)` off the end of a message.
fn split_position(message: &str) -> (&str, Option<(usize, usize)>) {
    let split = || {
        let (head, tail) = message.rsplit_once(" (line ")?;
        let (line, column) = tail.strip_suffix(')')?.split_once(", column ")?;
        Some((head, (line.parse().ok()?, column.parse().ok()?)))
    };
    match split() {
        Some((head, position)) => (head, Some(position)),
        None => (message, None),
    }
}
