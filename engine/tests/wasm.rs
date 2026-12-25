//! The WebAssembly module answers as this build does, which the other tests compare with the
//! program. Needs `build.sh` to have run, and bun.

mod support;

use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::fmt::Write;
use std::path::Path;
use std::process::Command;
use support::corpus::cases;
use support::odd::{Rng, Seeds, request};
use support::scenes::{PORTS, scenes};
use support::{Dir, examples};
use upstreamer_playground::{convert, inspect, trace};

const NOW: i64 = 1_800_000_000;

/// One call per line, with its answer.
#[derive(Default)]
struct Answers(String);

impl Answers {
    fn add(&mut self, call: &str, args: Value, answer: Value) {
        let line = json!({ "call": call, "args": args, "answer": answer });
        writeln!(self.0, "{line}").unwrap();
    }

    fn config(&mut self, text: &str, format: &str, includes: &BTreeMap<String, String>) {
        let report = inspect(text, format, includes);
        for request in requests(&report["map"]) {
            let answer = trace(text, format, &request, includes, NOW);
            self.add("trace", json!([text, format, request, includes]), answer);
        }
        self.add("inspect", json!([text, format, includes]), report);
        self.add("convert", json!([text, format]), convert(text, format));
    }
}

/// A few requests for every host of every listener.
fn requests(map: &Value) -> Vec<Value> {
    let mut requests = Vec::new();
    for listener in map["listeners"].as_array().into_iter().flatten() {
        let (scheme, protocols) = match listener["kind"].as_str().unwrap() {
            "http" => ("http", &["h1"][..]),
            "https" => ("https", &["h1", "h2"][..]),
            _ => ("https", &["h3"][..]),
        };
        for site in listener["sites"].as_array().unwrap() {
            for host in site["hosts"].as_array().unwrap() {
                let host = host.as_str().unwrap().replace('*', "any");
                for (protocol, path) in protocols.iter().flat_map(|p| [(p, "/"), (p, "/api/a?b=c")])
                {
                    let url = format!("{scheme}://{host}:{}{path}", listener["port"]);
                    requests.push(json!({
                        "url": url, "protocol": protocol, "client": "2001:db8::7", "now": NOW,
                        "headers": [["Cookie", "a=1; b=é"], ["Accept-Encoding", "gzip, br"]],
                    }));
                }
            }
        }
    }
    requests
}

#[test]
fn the_module_answers_as_this_build() {
    let package = Path::new(env!("CARGO_MANIFEST_DIR"));
    let module = package.join("pkg/engine_bg.wasm");
    assert!(module.exists(), "build.sh has not written {module:?}");
    let none = BTreeMap::new();
    let mut answers = Answers::default();
    for (_, text) in examples() {
        answers.config(&text, "toml", &none);
    }
    for case in cases() {
        let here = |text: &str| text.replace("@dir@", "/etc/upstreamer");
        let files = case.files.iter();
        let includes = files
            .map(|(name, text)| (here(&format!("@dir@/{name}")), here(text)))
            .collect();
        answers.config(&here(&case.text), case.format, &includes);
    }
    for scene in scenes() {
        let here = |text: &str| {
            let ports = PORTS.iter().zip(8000..);
            ports.fold(text.replace("@dir@", "/srv"), |text, (name, port)| {
                text.replace(&format!("@{name}@"), &port.to_string())
            })
        };
        let mut config = scene.config;
        config["version"] = 1.into();
        config["listen"] = json!({ "http": ["127.0.0.1:8000"], "https": ["127.0.0.1:8001"] });
        let text = here(&config.to_string());
        for request in scene.requests {
            let headers: Vec<_> = request.headers.iter().map(|(n, v)| [*n, *v]).collect();
            let request = json!({
                "method": request.method, "url": here(request.url), "headers": headers,
                "protocol": request.protocol, "client": "127.0.0.1", "now": NOW,
                "down": ["127.0.0.1:8003"],
            });
            let answer = trace(&text, "json", &request, &none, NOW);
            answers.add("trace", json!([text, "json", request]), answer);
        }
        answers.config(&text, "json", &none);
    }
    let (seeds, mut rng) = (Seeds::new(), Rng(1));
    for _ in 0..1500 {
        let (format, text) = seeds.input(&mut rng);
        let report = inspect(&text, format, &none);
        let mut request = request(&report, &mut rng);
        request["now"] = NOW.into();
        let answer = trace(&text, format, &request, &none, NOW);
        answers.add("trace", json!([text, format, request]), answer);
        answers.add("inspect", json!([text, format]), report);
        answers.add("convert", json!([text, format]), convert(&text, format));
    }

    let dir = Dir::new();
    dir.write("answers", &answers.0);
    let status = Command::new("bun")
        .args(["test", "./tests/wasm.test.ts"])
        .current_dir(package)
        .env("ANSWERS", dir.path().join("answers"))
        .status()
        .expect("bun is on the PATH");
    assert!(status.success());
}
