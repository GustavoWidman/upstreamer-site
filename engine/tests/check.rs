//! `inspect` says what `upstreamer check` prints, to the byte.

mod support;

use std::collections::BTreeMap;
use support::corpus::{Case, cases};
use support::{Dir, all, examples, run};
use upstreamer_playground::{convert, inspect};

fn agrees(case: &Case) -> Result<(), String> {
    let dir = Dir::new();
    let here = |text: &str| text.replace("@dir@", dir.path().to_str().unwrap());
    let text = here(&case.text);
    let file = format!("config.{}", case.format);
    dir.write(&file, &text);
    let mut includes = BTreeMap::new();
    for (name, text) in &case.files {
        dir.write(name, &here(text));
        includes.insert(here(&format!("@dir@/{name}")), here(text));
    }
    let (status, stdout, stderr) = run(dir.path(), &["check", &file]);

    let report = inspect(&text, case.format, &includes);
    let ok = report["ok"].as_bool().unwrap();
    let found = &report[if ok { "warnings" } else { "diagnostics" }];
    let printed: String = found
        .as_array()
        .unwrap()
        .iter()
        .map(|d| format!("{}\n", d["text"].as_str().unwrap()))
        .collect();
    let summary = match report["summary"].as_str() {
        Some(line) => format!("{line}\n"),
        None => String::new(),
    };
    if (status, &stdout, &stderr) == (i32::from(!ok), &summary, &printed) {
        return Ok(());
    }
    Err(format!(
        "{} ({})\nprogram, exit {status}:\n{stdout}{stderr}engine, ok {ok}:\n{summary}{printed}",
        case.name, case.format
    ))
}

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
