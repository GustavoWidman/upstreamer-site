//! No text and no request makes the engine panic, which on a page would end the module.
//! Runs for two seconds, or for FUZZ_SECONDS; FUZZ_SEED repeats a run.

mod support;

use serde_json::{Value, json};
use std::cell::RefCell;
use std::collections::BTreeMap;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::time::{Duration, Instant, SystemTime};
use support::corpus::cases;
use support::examples;
use support::scenes::scenes;
use upstreamer_playground::{convert, inspect, trace};

/// xorshift64*, which needs no crate.
struct Rng(u64);

impl Rng {
    fn below(&mut self, n: usize) -> usize {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        (self.0.wrapping_mul(0x2545_f491_4f6c_dd1d) >> 33) as usize % n.max(1)
    }

    fn pick<'a, T>(&mut self, of: &'a [T]) -> &'a T {
        &of[self.below(of.len())]
    }
}

const PIECES: &[&str] = &[
    "\"",
    "'",
    "\"\"\"",
    "{",
    "}",
    "[",
    "]",
    "[[",
    "]]",
    ",",
    ".",
    ":",
    "=",
    "\n",
    "\r",
    "\\",
    "\0",
    "#",
    "*",
    "/",
    "//",
    "%",
    "%2",
    "%zz",
    "-",
    "-1",
    "0",
    "1e999",
    "18446744073709551616",
    "4294967296",
    "65536",
    "nan",
    "inf",
    "true",
    "null",
    "é",
    "🦀",
    "\u{feff}",
    "\u{202e}",
    "{{",
    "}}",
    "{re.99}",
    "{host}",
    "{query.}",
    "{header.X}",
    "{vars.a}",
    "{err.status_code}",
    "(?i)",
    "(a*)*",
    "\\p{L}",
    "[^",
    "a{1000}",
    "(a{1000}){1000}",
    "1/s",
    "0/s",
    "4294967295/s",
    "1h",
    "-1s",
    "99999999999d",
    "http://",
    "https://[::1]:0",
    "http://a:99999",
    "[::]:443",
    "0.0.0.0:0",
    "2001:db8::/129",
    "*.",
    "xn--",
    "2026-02-30T00:00:00Z",
    "0000-01-01T00:00:00+23:59",
    "\\u0000",
    "\\ud800",
];

const VALUES: &[&str] = &[
    "null",
    "true",
    "0",
    "-1",
    "1.5",
    "1e300",
    "18446744073709551615",
    "\"\"",
    "\"*\"",
    "[]",
    "{}",
    "[[]]",
    "[{}]",
    "{\"\":\"\"}",
    "\"{host}\"",
    "\"/\"",
    "\"http://a\"",
    "\"1/s\"",
    "65535",
    "599",
];

fn nodes(value: &Value, out: &mut Vec<Value>) {
    out.push(value.clone());
    match value {
        Value::Array(all) => all.iter().for_each(|v| nodes(v, out)),
        Value::Object(all) => all.values().for_each(|v| nodes(v, out)),
        _ => {}
    }
}

/// Replaces, drops or repeats something somewhere below `value`.
fn graft(value: &mut Value, pool: &[Value], rng: &mut Rng) {
    let deeper = rng.below(6) != 0;
    match value {
        Value::Array(all) if deeper && !all.is_empty() => {
            let at = rng.below(all.len());
            match rng.below(12) {
                0 => drop(all.remove(at)),
                1 => all.push(all[at].clone()),
                _ => graft(&mut all[at], pool, rng),
            }
        }
        Value::Object(all) if deeper && !all.is_empty() => {
            let key = all.keys().nth(rng.below(all.len())).unwrap().clone();
            match rng.below(12) {
                0 => drop(all.remove(&key)),
                1 => {
                    let value = all.remove(&key).unwrap();
                    all.insert((*rng.pick(PIECES)).to_owned(), value);
                }
                _ => graft(&mut all[&key], pool, rng),
            }
        }
        value => {
            *value = match rng.below(3) {
                0 => serde_json::from_str(rng.pick(VALUES)).unwrap(),
                1 => match value.as_str() {
                    Some(text) => scribble(text, text, rng).into(),
                    None => (*rng.pick(PIECES)).into(),
                },
                _ => rng.pick(pool).clone(),
            }
        }
    }
}

fn boundary(text: &str, rng: &mut Rng) -> usize {
    let mut at = rng.below(text.len() + 1);
    while !text.is_char_boundary(at) {
        at -= 1;
    }
    at
}

/// One edit of a text: a piece put in, a range cut, repeated or taken from `other`.
fn scribble(text: &str, other: &str, rng: &mut Rng) -> String {
    let (a, b) = (boundary(text, rng), boundary(text, rng));
    // Mostly small ranges: a config cut in half has one mistake, whatever the halves.
    let end = match rng.below(4) {
        0 => a.max(b),
        _ => (a..=(a + 1 + rng.below(12)).min(text.len()))
            .rev()
            .find(|&at| text.is_char_boundary(at))
            .unwrap_or(a),
    };
    let start = a.min(end);
    let (head, middle, tail) = (&text[..start], &text[start..end], &text[end..]);
    match rng.below(5) {
        0 => format!("{head}{tail}"),
        1 => format!("{head}{middle}{middle}{tail}"),
        2 => {
            let from = boundary(other, rng);
            format!("{head}{}{tail}", &other[from..])
        }
        _ => format!("{head}{}{tail}", rng.pick(PIECES)),
    }
}

fn request(report: &Value, rng: &mut Rng) -> Value {
    let map = &report["map"];
    let listener = match map["listeners"].as_array() {
        Some(all) if !all.is_empty() => rng.pick(all).clone(),
        _ => Value::Null,
    };
    let hosts = &listener["sites"][0]["hosts"];
    let host = hosts[0].as_str().unwrap_or("a.example").replace('*', "a.b");
    let scheme = if listener["kind"] == "http" {
        "http"
    } else {
        "https"
    };
    let paths = [
        "/",
        "",
        "/api/v1?x=1&k=2",
        "?q",
        "/a%2f..%00",
        "//a/../../b",
        "/é#f",
        "/u/1/2",
    ];
    let mut url = format!("{scheme}://{host}:{}{}", listener["port"], rng.pick(&paths));
    let mut client = (*rng.pick(&["192.0.2.1", "::1", "127.0.0.1:0", "10.0.0.1"])).to_owned();
    let names = [
        "Host",
        "Cookie",
        "X-Forwarded-For",
        "Accept-Encoding",
        "Connection",
        "Upgrade",
        "Content-Length",
        "Transfer-Encoding",
        "Range",
        "If-None-Match",
        "Max-Forwards",
        "",
        "a b",
        "é",
    ];
    let mut headers = Vec::new();
    for _ in 0..rng.below(5) {
        let value = match rng.below(3) {
            0 => (*rng.pick(PIECES)).to_owned(),
            1 => "a=1; b=2, chunked, gzip;q=0.1".to_owned(),
            _ => rng.below(9999).to_string(),
        };
        headers.push(json!([rng.pick(&names), value]));
    }
    if rng.below(5) == 0 {
        url = scribble(&url, &client, rng);
    }
    if rng.below(20) == 0 {
        client = scribble(&client, &url, rng);
    }
    let mut request = json!({
        "method": rng.pick(&["GET", "HEAD", "POST", "OPTIONS", "CONNECT", "TRACE", "", "G T"]),
        "url": url, "client": client, "headers": headers,
        "protocol": match listener["kind"].as_str() {
            Some("quic") => "h3",
            Some("https") => *rng.pick(&["h1", "h2"]),
            _ => "h1",
        },
    });
    if rng.below(2) == 0 {
        request["files"] = json!(["/srv/www/index.html", "/srv/www/a.html", "", "a", "/"]);
    }
    if rng.below(3) == 0 {
        let origins = map["origins"].as_array().into_iter().flatten();
        request["down"] = origins.map(|origin| origin["url"].clone()).collect();
    }
    if rng.below(20) == 0 {
        request["now"] = json!(*rng.pick(&[i64::MIN, -1, 0, i64::MAX]));
    }
    request
}

#[test]
fn nothing_panics() {
    let mut texts: Vec<(&str, String)> = Vec::new();
    texts.extend(examples().into_iter().map(|(_, text)| ("toml", text)));
    texts.extend(cases().into_iter().map(|case| (case.format, case.text)));
    for scene in scenes() {
        let mut config = scene.config;
        config["version"] = 1.into();
        let config = config.to_string().replace("@dir@", "/srv");
        let config = config.replace("@dead@", "7").replace("@", "9");
        texts.push(("json", config));
    }
    let parsed: Vec<Value> = texts
        .iter()
        .filter(|(format, _)| *format == "json")
        .filter_map(|(_, text)| serde_json::from_str(text).ok())
        .collect();
    let mut pool = Vec::new();
    parsed.iter().for_each(|value| nodes(value, &mut pool));

    let number = |name: &str| std::env::var(name).ok().and_then(|text| text.parse().ok());
    let time = SystemTime::UNIX_EPOCH.elapsed().unwrap().as_nanos() as u64;
    let seed = number("FUZZ_SEED").unwrap_or(time);
    let until = Instant::now() + Duration::from_secs(number("FUZZ_SECONDS").unwrap_or(2));
    println!("FUZZ_SEED={seed}");

    std::panic::set_hook(Box::new(|info| {
        FAILURE.with_borrow_mut(|failure| *failure = info.to_string());
    }));
    let counts: Vec<(u64, u64)> = std::thread::scope(|scope| {
        let threads: Vec<_> = (0..3)
            .map(|i| {
                let (texts, parsed, pool) = (&texts, &parsed, &pool);
                scope.spawn(move || run(texts, parsed, pool, Rng((seed + i) | 1), until))
            })
            .collect();
        threads.into_iter().map(|t| t.join().unwrap()).collect()
    });
    let _ = std::panic::take_hook();
    let (inputs, accepted) = counts
        .into_iter()
        .fold((0, 0), |(a, b), (c, d)| (a + c, b + d));
    println!("{inputs} inputs, {accepted} of them configs that compile");
}

thread_local! {
    static FAILURE: RefCell<String> = const { RefCell::new(String::new()) };
}

fn run(
    texts: &[(&str, String)],
    parsed: &[Value],
    pool: &[Value],
    mut rng: Rng,
    until: Instant,
) -> (u64, u64) {
    let rng = &mut rng;
    let (mut inputs, mut accepted) = (0, 0);
    while Instant::now() < until {
        let (format, text) = match rng.below(3) {
            0 => {
                let (format, text) = rng.pick(texts);
                let mut text = text.clone();
                for _ in 0..=rng.below(3) {
                    text = scribble(&text, &rng.pick(texts).1.clone(), rng);
                }
                (*format, text)
            }
            _ => {
                let mut value = rng.pick(parsed).clone();
                for _ in 0..=rng.below(3) {
                    graft(&mut value, pool, rng);
                }
                ("json", value.to_string())
            }
        };
        let includes = BTreeMap::from([("/a.toml".to_owned(), rng.pick(texts).1.clone())]);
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
        let report = done.unwrap_or_else(|_| {
            let failure = FAILURE.take();
            eprintln!("{failure}\nrequest: {asked}\n{format}:\n{text}");
            std::process::exit(1)
        });
        for d in report["diagnostics"].as_array().into_iter().flatten() {
            assert!(
                !d["text"]
                    .as_str()
                    .unwrap()
                    .contains("the playground failed"),
                "{text}"
            );
        }
        inputs += 1;
        accepted += u64::from(report["ok"] == true);
    }
    (inputs, accepted)
}
