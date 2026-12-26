//! The three functions of the playground, in JSON.

mod cache;
pub(crate) mod json;
mod map;
mod named;
mod positions;
mod report;
mod sources;
pub(crate) mod tape;
mod trace;

use crate::config::Format;
use crate::plan::load::check_text;
pub(crate) use json::json;
pub(crate) use named::steps;
use serde_json::Value;
use sources::Includes;
use std::collections::BTreeMap;
use std::path::Path;

/// What `upstreamer check` makes of a config, and the map of one it accepts.
///
/// `format` is `toml` or `json`. `includes` holds the text of the files `include` steps name,
/// by path; a config that names another one gets a diagnostic of the source `playground`.
pub fn inspect(text: &str, format: &str, includes: &BTreeMap<String, String>) -> Value {
    let format = parse_format(format);
    let includes = Includes(includes.clone());
    let checked = match check_text(file_name(format), format, text.as_bytes(), &includes) {
        Ok(checked) => checked,
        Err(diagnostics) => return report::failed(&diagnostics, text, format, &includes),
    };
    let plan = match named::plan(&checked.doc.value, &includes) {
        Ok(plan) => plan,
        Err(problem) => return report::broken(&problem),
    };
    json!({
        "ok": true,
        "summary": crate::program::check_line(&checked.report),
        "warnings": report::diagnostics(&checked.report.warnings, text, format, &includes),
        "map": map::map(&checked, &plan, text, format, &includes),
    })
}

/// What happens to `request` under a config: see `types.d.ts` for both shapes.
/// `now`, in unix seconds, is the clock of a request that names none.
pub fn trace(
    text: &str,
    format: &str,
    request: &Value,
    includes: &BTreeMap<String, String>,
    now: i64,
) -> Value {
    let format = parse_format(format);
    let includes = Includes(includes.clone());
    let checked = match check_text(file_name(format), format, text.as_bytes(), &includes) {
        Ok(checked) => checked,
        Err(diagnostics) => return report::failed(&diagnostics, text, format, &includes),
    };
    let plan = match named::plan(&checked.doc.value, &includes) {
        Ok(plan) => plan,
        Err(problem) => return report::broken(&problem),
    };
    let request = match trace::Request::read(request) {
        Ok(request) => request,
        Err(message) => return report::unusable(&message),
    };
    let map = map::map(&checked, &plan, text, format, &includes);
    trace::trace(plan, &map, &request, now)
}

/// What `upstreamer convert` makes of a document: the other syntax, or why there is none.
pub fn convert(text: &str, from: &str) -> Value {
    match crate::program::converted(file_name(parse_format(from)), text.as_bytes()) {
        Ok(text) => json!({ "text": text }),
        Err(error) => json!({ "error": error }),
    }
}

/// `toml`, in any case, is TOML; anything else JSON, as the program reads a file's extension.
fn parse_format(name: &str) -> Format {
    match name.eq_ignore_ascii_case("toml") {
        true => Format::Toml,
        false => Format::Json,
    }
}

/// The name a config has in diagnostics.
fn file_name(format: Format) -> &'static Path {
    Path::new(match format {
        Format::Toml => "config.toml",
        Format::Json => "config.json",
    })
}
