//! Inputs nobody would write: none makes the engine panic, which on a page would end the
//! module, and the program says the same of each. Every test runs for two seconds, or for
//! FUZZ_SECONDS; FUZZ_SEED repeats a run.

mod support;

use serde_json::Value;
use std::collections::BTreeMap;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::time::{Duration, Instant, SystemTime};
use support::agrees;
use support::corpus::Case;
use support::odd::{Rng, Seeds, request};
use upstreamer_playground::{convert, inspect, trace};

/// Runs `check` on inputs from three threads for a while. It says whether the config compiled.
fn fuzz(check: impl Fn(&Seeds, &mut Rng) -> bool + Sync) {
    let number = |name: &str| std::env::var(name).ok().and_then(|text| text.parse().ok());
    let time = SystemTime::UNIX_EPOCH.elapsed().unwrap().as_nanos() as u64;
    let seed = number("FUZZ_SEED").unwrap_or(time);
    let seeds = Seeds::new();
    let until = Instant::now() + Duration::from_secs(number("FUZZ_SECONDS").unwrap_or(2));
    println!("FUZZ_SEED={seed}");
    let work = |i: u64| {
        let mut rng = Rng(seed.wrapping_add(i * 2) | 1);
        let (mut inputs, mut accepted) = (0, 0);
        while Instant::now() < until {
            inputs += 1;
            accepted += u64::from(check(&seeds, &mut rng));
        }
        (inputs, accepted)
    };
    let work = &work;
    let counts: Vec<(u64, u64)> = std::thread::scope(|scope| {
        let threads: Vec<_> = (0..3).map(|i| scope.spawn(move || work(i))).collect();
        threads
            .into_iter()
            .map(|t| t.join().expect("no input fails"))
            .collect()
    });
    let inputs: u64 = counts.iter().map(|(inputs, _)| inputs).sum();
    let accepted: u64 = counts.iter().map(|(_, accepted)| accepted).sum();
    println!("{inputs} inputs, {accepted} of them configs that compile");
}

#[test]
fn nothing_panics() {
    fuzz(|seeds, rng| {
        let (format, text) = seeds.input(rng);
        let includes = BTreeMap::from([("/a.toml".to_owned(), rng.pick(&seeds.texts).1.clone())]);
        let mut asked = Value::Null;
        let done = catch_unwind(AssertUnwindSafe(|| {
            let report = inspect(&text, format, &includes);
            for _ in 0..3 {
                asked = request(&report, rng);
                trace(&text, format, &asked, &includes, 1_800_000_000);
            }
            asked = Value::Null;
            convert(&text, format);
            report
        }));
        let Ok(report) = done else {
            panic!("on this {format}, and the request {asked}:\n{text}");
        };
        for d in report["diagnostics"].as_array().into_iter().flatten() {
            let line = d["text"].as_str().unwrap();
            assert!(!line.contains("the playground failed"), "{line}\n{text}");
        }
        report["ok"] == true
    });
}

#[test]
fn odd_configs_get_the_diagnostics_the_program_prints() {
    fuzz(|seeds, rng| {
        let (format, text) = seeds.input(rng);
        let report = inspect(&text, format, &BTreeMap::new());
        let list = report["diagnostics"].as_array().into_iter().flatten();
        // The program would read the included file.
        if list.clone().any(|d| d["source"] != "upstreamer") {
            return false;
        }
        let case = Case {
            name: "an input".to_owned(),
            format,
            text,
            files: Vec::new(),
        };
        if let Err(difference) = agrees(&case) {
            panic!("{difference}\non:\n{}", case.text);
        }
        report["ok"] == true
    });
}
