//! `inspect` says what `upstreamer check` prints, to the byte.

mod support;

use serde_json::{Value, json};
use std::collections::BTreeMap;
use support::corpus::{ARGON2, BCRYPT, Case, cases};
use support::{Dir, agrees, all, examples, run};
use upstreamer_playground::{convert, inspect, trace};

#[test]
fn the_examples_are_checked_as_the_program_checks_them() {
    let examples: Vec<Case> = examples()
        .into_iter()
        .map(|(name, text)| Case {
            name,
            format: "toml",
            text,
            files: Vec::new(),
        })
        .collect();
    all(&examples, agrees);
}

#[test]
fn broken_configs_get_the_diagnostics_the_program_prints() {
    let cases = cases();
    let broken = cases.iter().filter(|case| {
        let report = inspect(&case.text, case.format, &BTreeMap::new());
        report["ok"] == false
    });
    assert!(broken.count() > 200, "the corpus is there to be refused");
    all(&cases, agrees);
}

/// A line and a column for every diagnostic that points at a value, in either syntax.
#[test]
fn diagnostics_say_where_they_are() {
    for case in cases().iter().filter(|case| case.files.is_empty()) {
        let report = inspect(&case.text, case.format, &BTreeMap::new());
        for list in ["warnings", "diagnostics"] {
            for d in report[list].as_array().into_iter().flatten() {
                assert!(
                    d["pointer"] == "" || d["line"].is_u64(),
                    "{}: {d}",
                    case.name
                );
            }
        }
    }
}

/// Neither a report nor a trace has a hash in it, but for the text of a config's own conversion.
#[test]
fn a_hash_stays_in_the_config() {
    let shows = |value: &Value| {
        let text = value.to_string();
        [&BCRYPT[7..], &ARGON2[30..]]
            .iter()
            .any(|hash| text.contains(hash))
    };
    let mut asked = 0;
    for case in cases()
        .iter()
        .filter(|case| case.text.contains("basicAuth"))
    {
        let files = case.files.iter();
        let includes = files
            .map(|(name, text)| (format!("@dir@/{name}"), text.clone()))
            .collect();
        let report = inspect(&case.text, case.format, &includes);
        assert!(!shows(&report), "{}: {report:#}", case.name);
        for login in ["right", "wrong", "none"] {
            let request =
                json!({ "url": "http://a.example/", "client": "192.0.2.1", "login": login });
            let traced = trace(&case.text, case.format, &request, &includes, 0);
            assert!(!shows(&traced), "{}: {traced:#}", case.name);
            asked += u32::from(traced["events"][0]["did"]["login"] == login);
        }
    }
    assert!(asked > 10, "{asked}");
}

#[test]
fn documents_convert_as_the_program_converts_them() {
    let mut documents: Vec<(&str, String)> = Vec::new();
    documents.extend(examples().into_iter().map(|(_, text)| ("toml", text)));
    documents.extend(cases().into_iter().map(|case| (case.format, case.text)));
    all(&documents, |(format, text)| {
        let dir = Dir::new();
        let file = format!("config.{format}");
        dir.write(&file, text);
        let (status, stdout, stderr) = run(dir.path(), &["convert", &file]);
        let ours = convert(text, format);
        let agrees = match status {
            0 => ours["text"] == stdout.as_str(),
            _ => format!("{file}: {}\n", ours["error"].as_str().unwrap_or_default()) == stderr,
        };
        match agrees {
            true => Ok(()),
            false => Err(format!(
                "{text}\nprogram:\n{stdout}{stderr}\nengine:\n{ours}"
            )),
        }
    });
}
