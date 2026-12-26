//! Configs and requests nobody would write, made by changing those of the other tests.

use super::corpus::{BCRYPT, cases};
use super::examples;
use super::scenes::{PORTS, scenes};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use upstreamer_playground::{convert, inspect};

/// xorshift64*, which needs no crate.
pub struct Rng(pub u64);

impl Rng {
    pub fn below(&mut self, n: usize) -> usize {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        (self.0.wrapping_mul(0x2545_f491_4f6c_dd1d) >> 33) as usize % n.max(1)
    }

    pub fn pick<'a, T>(&mut self, of: &'a [T]) -> &'a T {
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
    BCRYPT,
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

/// A request for a listener of the report's map, more or less.
pub fn request(report: &Value, rng: &mut Rng) -> Value {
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
        "/api%2Fv1;a=b/c%3Fd",
        "/public%2Fadmin",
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
        "Remote_User",
        "Authorization",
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
    if rng.below(3) == 0 {
        let origins = map["origins"].as_array().into_iter().flatten();
        request["auth"] = origins
            .map(|origin| {
                let status = *rng.pick(&[200, 204, 302, 401, 403, 500, 599]);
                (origin["url"].as_str().unwrap().to_owned(), json!(status))
            })
            .collect();
    }
    if rng.below(3) == 0 {
        request["login"] = json!(rng.pick(&["right", "wrong", "none"]));
        request["user"] = json!(rng.pick(&["alice", "bob", "", "a:b", "é", "\n"]));
    }
    if rng.below(20) == 0 {
        request["now"] = json!(*rng.pick(&[i64::MIN, -1, 0, i64::MAX]));
    }
    request
}

/// What inputs are made from.
pub struct Seeds {
    pub texts: Vec<(&'static str, String)>,
    /// The texts as values, and every value inside them.
    parsed: Vec<Value>,
    pool: Vec<Value>,
}

impl Seeds {
    pub fn new() -> Seeds {
        let mut texts: Vec<(&str, String)> = Vec::new();
        texts.extend(examples().into_iter().map(|(_, text)| ("toml", text)));
        let cases = cases().into_iter();
        texts.extend(cases.map(|case| (case.format, case.text.replace("@dir@", "/srv"))));
        for scene in scenes() {
            let mut config = scene.config;
            config["version"] = 1.into();
            let config = PORTS.iter().fold(config.to_string(), |text, name| {
                text.replace(&format!("@{name}@"), "8080")
            });
            texts.push(("json", config.replace("@dir@", "/srv")));
        }
        // Broken configs give odd parts, and most inputs start from one that compiles.
        let good = |format: &str, text: &str| inspect(text, format, &BTreeMap::new())["ok"] == true;
        let whole: Vec<_> = texts
            .iter()
            .filter(|(format, text)| good(format, text))
            .cloned()
            .collect();
        for _ in 0..texts.len() / whole.len() * 3 {
            texts.extend(whole.iter().cloned());
        }
        let parsed: Vec<Value> = texts
            .iter()
            .map(|(format, text)| match *format {
                "json" => text.clone(),
                _ => convert(text, format)["text"]
                    .as_str()
                    .unwrap_or_default()
                    .to_owned(),
            })
            .filter_map(|text| serde_json::from_str(&text).ok())
            .collect();
        let mut pool = Vec::new();
        parsed.iter().for_each(|value| nodes(value, &mut pool));
        Seeds {
            texts,
            parsed,
            pool,
        }
    }

    /// A config, its format first.
    pub fn input(&self, rng: &mut Rng) -> (&'static str, String) {
        match rng.below(8) {
            0 => rng.pick(&self.texts).clone(),
            1 | 2 => {
                let (format, text) = rng.pick(&self.texts);
                let mut text = text.clone();
                for _ in 0..=rng.below(2) {
                    text = scribble(&text, &rng.pick(&self.texts).1, rng);
                }
                (format, text)
            }
            _ => {
                let mut value = rng.pick(&self.parsed).clone();
                for _ in 0..=rng.below(2) {
                    graft(&mut value, &self.pool, rng);
                }
                ("json", value.to_string())
            }
        }
    }
}
