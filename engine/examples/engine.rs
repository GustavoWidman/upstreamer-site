//! The engine's functions on the command line: `inspect FILE`, `trace FILE REQUEST` with the
//! request as JSON, and `convert FILE`. A file whose name does not end in `.toml` is JSON.

use std::collections::BTreeMap;
use std::process::ExitCode;
use std::time::SystemTime;
use upstreamer_playground::{convert, inspect, trace};

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let (command, file) = match args[..] {
        [command, file, ..] => (command, file),
        _ => ("", ""),
    };
    let format = file.rsplit('.').next().unwrap_or_default();
    let text = std::fs::read_to_string(file).unwrap_or_default();
    let includes = BTreeMap::new();
    let now = SystemTime::UNIX_EPOCH
        .elapsed()
        .map_or(0, |d| d.as_secs() as i64);
    let out = match (command, args.get(2)) {
        ("inspect", None) => inspect(&text, format, &includes),
        ("trace", Some(request)) => {
            let request = serde_json::from_str(request).unwrap_or_default();
            trace(&text, format, &request, &includes, now)
        }
        ("convert", None) => convert(&text, format),
        _ => {
            eprintln!("usage: engine inspect FILE | trace FILE REQUEST | convert FILE");
            return ExitCode::FAILURE;
        }
    };
    println!("{out:#}");
    ExitCode::SUCCESS
}
