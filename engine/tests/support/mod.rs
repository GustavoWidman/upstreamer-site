//! The real program, and the configs it and the engine are compared on.
#![allow(dead_code)]

use corpus::Case;
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;
use std::sync::atomic::{AtomicUsize, Ordering};
use upstreamer_playground::inspect;

pub mod corpus;
pub mod live;
pub mod odd;
pub mod scenes;

/// The program to agree with: a release, or any build with the `kubernetes` feature, of the
/// source this crate was built from.
pub fn program() -> PathBuf {
    let path = std::env::var_os("UPSTREAMER_BIN")
        .expect("UPSTREAMER_BIN names the upstreamer program to compare with");
    PathBuf::from(path)
}

/// Exit status, standard output and standard error of one run in `dir`.
pub fn run(dir: &Path, args: &[&str]) -> (i32, String, String) {
    let output = Command::new(program())
        .args(args)
        .current_dir(dir)
        .output()
        .expect("the program starts");
    let text = |bytes: Vec<u8>| String::from_utf8(bytes).expect("the program prints UTF-8");
    (
        output.status.code().expect("the program exits"),
        text(output.stdout),
        text(output.stderr),
    )
}

/// A directory of its own under cargo's, removed when dropped.
pub struct Dir(PathBuf);

impl Dir {
    pub fn new() -> Dir {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let name = format!(
            "{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        );
        let dir = Path::new(env!("CARGO_TARGET_TMPDIR")).join(name);
        std::fs::create_dir_all(&dir).expect("a directory for the test");
        // The program names files by the path it is given, so a test gives the one it opens.
        Dir(dir.canonicalize().expect("the directory exists"))
    }

    pub fn path(&self) -> &Path {
        &self.0
    }

    pub fn write(&self, name: &str, text: &str) {
        std::fs::write(self.0.join(name), text).expect("the test's file is written");
    }
}

impl Drop for Dir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// Calls `check` for every item on a few threads, and fails with all it returned.
pub fn all<T: Sync>(items: &[T], check: impl Fn(&T) -> Result<(), String> + Sync) {
    let next = AtomicUsize::new(0);
    let failures = Mutex::new(Vec::new());
    std::thread::scope(|scope| {
        for _ in 0..4 {
            scope.spawn(|| {
                while let Some(item) = items.get(next.fetch_add(1, Ordering::Relaxed)) {
                    if let Err(failure) = check(item) {
                        failures.lock().unwrap().push(failure);
                    }
                }
            });
        }
    });
    let failures = failures.into_inner().unwrap();
    assert!(
        failures.is_empty(),
        "{} of {} differ:\n\n{}",
        failures.len(),
        items.len(),
        failures.join("\n\n")
    );
}

/// The example configs of the source the engine was built from.
pub fn examples() -> Vec<(String, String)> {
    let dir = Path::new(env!("UPSTREAMER_EXAMPLES"));
    let mut found: Vec<(String, String)> = std::fs::read_dir(dir)
        .expect("upstreamer has examples")
        .map(|entry| entry.expect("a readable directory").path())
        .filter(|path| path.extension().is_some_and(|e| e == "toml"))
        .map(|path| {
            let name = path.file_stem().unwrap().to_string_lossy().into_owned();
            (name, std::fs::read_to_string(&path).expect("an example"))
        })
        .collect();
    found.sort();
    assert!(!found.is_empty(), "no example in {}", dir.display());
    found
}

/// A config of one plain site with these routes.
pub fn site(routes: Value) -> Value {
    json!({
        "version": 1,
        "sites": [{ "name": "a", "hosts": ["a.example"], "routes": routes }],
    })
}

/// Whether `inspect` says what `upstreamer check` prints, to the byte.
pub fn agrees(case: &Case) -> Result<(), String> {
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
