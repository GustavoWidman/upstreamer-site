//! `trace` says what `upstreamer run` does with the same request: the same status and answer,
//! the same request at the origin, the same headers, and the same step in its metrics.

mod support;

use base64ct::{Base64, Encoding};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::time::{Duration, SystemTime};
use support::live::{
    Answer, Program, Seen, Told, auth_server, free_port, headers, origin, plain, secure,
};
use support::scenes::{CACHED, PORTS, Request, Scene, scenes};
use support::{Dir, all};
use upstreamer_playground::{inspect, trace};

fn plays(scene: &Scene) -> Result<(), String> {
    let dir = Dir::new();
    let (seen, told) = (Seen::default(), Told::default());
    let port = |name: &str| match name {
        "one" | "two" | "three" => origin(&seen, false),
        "quiet" => origin(&seen, true),
        "auth" | "keys" => auth_server(&seen, &told),
        _ => free_port(),
    };
    let ports: BTreeMap<&str, u16> = PORTS.map(|name| (name, port(name))).into();
    let metrics = free_port();
    let here = |text: &str| {
        let text = text.replace("@dir@", dir.path().to_str().unwrap());
        let fill = |text: String, (name, port): (&&str, &u16)| {
            text.replace(&format!("@{name}@"), &port.to_string())
        };
        ports.iter().fold(text, fill)
    };
    let mut files = Vec::new();
    for (name, text) in scene.files {
        let path = dir.path().join(name);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, text).unwrap();
        files.push(path.to_str().unwrap().to_owned());
    }

    // Every scene has a site of metrics beside its own, which counts the steps that answer.
    let mut config = scene.config.clone();
    config["version"] = 1.into();
    config["acme"] = json!({ "stateDirectory": "@dir@/acme" });
    if config["listen"].is_null() {
        config["listen"] = json!({ "http": ["127.0.0.1:@http@"], "https": ["127.0.0.1:@https@"] });
    }
    config["sites"].as_array_mut().unwrap().push(json!({
        "name": "metrics", "hosts": ["*"], "listen": [format!("127.0.0.1:{metrics}")],
        "routes": [{ "metrics": {} }],
    }));
    let text = here(&config.to_string());
    dir.write("config.json", &text);
    let report = inspect(&text, "json", &BTreeMap::new());
    if report["ok"] != true {
        return Err(format!("{}: {report:#}", scene.name));
    }
    // Until a cache on disk is open, the program stores nothing.
    let open = match config["cache"]["path"].is_string() {
        true => "response cache in ",
        false => "",
    };
    let _program = Program::start(&dir, &[metrics], open);

    let mut answered: BTreeMap<String, u64> = BTreeMap::new();
    let mut problems = Vec::new();
    for request in &scene.requests {
        let url = here(request.url);
        let headers: Vec<(&str, String)> = request
            .headers
            .iter()
            .map(|(name, value)| (*name, here(value)))
            .collect();
        let url_of = |name: &str| format!("http://127.0.0.1:{}", ports[name]);
        let auth: BTreeMap<String, u16> = request
            .auth
            .iter()
            .map(|(name, status)| (url_of(name), *status))
            .collect();
        // The visitor's own login is right, unless the scene says otherwise.
        let own = headers
            .iter()
            .any(|(name, _)| name.eq_ignore_ascii_case("authorization"));
        let login = match request.login {
            Some((_, false)) => "wrong",
            None if !own => "none",
            _ => "right",
        };
        let traced = trace(
            &text,
            "json",
            &json!({
                "method": request.method, "url": url, "protocol": request.protocol,
                "headers": headers, "client": "127.0.0.1", "files": files,
                "down": [url_of("dead")], "auth": auth,
                "login": login, "user": request.login.map(|(user, _)| user),
            }),
            &BTreeMap::new(),
            SystemTime::UNIX_EPOCH.elapsed().unwrap().as_secs() as i64,
        );
        let map = &report["map"];
        for check in checks(&traced) {
            let site = traced["site"]["name"].as_str().unwrap();
            let route = name_at(map, check["step"].as_str().unwrap());
            let result = check["did"]["result"].as_str().unwrap();
            let series = format!(
                "upstreamer_auth_checks_total{{site=\"{site}\",route=\"{route}\",result=\"{result}\"}}"
            );
            *answered.entry(series).or_default() += 1;
            let answer = &check["did"]["answer"];
            if let Some(status) = answer["status"].as_u64() {
                told.answer(asked(map, check), status as u16, pairs(&answer["headers"]));
            }
        }
        seen.take();
        // A browser sends a login once a step has asked for one.
        let mut sent = headers.clone();
        if let Some((user, right)) = request.login.filter(|_| !own && asks_for_login(&traced)) {
            let password = if right { "made-up" } else { "not this" };
            let login = Base64::encode_string(format!("{user}:{password}").as_bytes());
            sent.push(("Authorization", format!("Basic {login}")));
        }
        let answer = send(request, &url, &sent);
        let mut wrong = Vec::new();
        let quiet = ports["quiet"];
        compare(
            map,
            &traced,
            answer.as_ref(),
            &seen.take(),
            quiet,
            &mut wrong,
        );
        cached(&traced, answer.as_ref(), &mut wrong);
        for outcome in [&traced["outcome"], &traced["error"]["outcome"]] {
            if let Some(result) = outcome["cache"]["result"].as_str() {
                let site = traced["site"]["name"].as_str().unwrap();
                let route = name_at(map, outcome["step"].as_str().unwrap());
                let series = format!(
                    "upstreamer_cache_requests_total{{site=\"{site}\",route=\"{route}\",result=\"{result}\"}}"
                );
                *answered.entry(series).or_default() += 1;
            }
        }
        if let (Some(answer), Some(site)) = (&answer, traced["site"]["name"].as_str()) {
            let class = answer.status / 100;
            let series = match route(map, &traced) {
                Some(route) => format!("site=\"{site}\",route=\"{route}\""),
                None => "site=\"\",route=\"\"".to_owned(),
            };
            let series = format!("upstreamer_requests_total{{{series},code=\"{class}xx\"}}");
            *answered.entry(series).or_default() += 1;
        }
        if !wrong.is_empty() {
            let line = format!("{} {} {}", request.protocol, request.method, request.url);
            problems.push(format!(
                "{line}\n  {}\nthe program: {answer:?}\nthe engine: {traced:#}",
                wrong.join("\n  ")
            ));
        }
    }
    let counted = counted(metrics, &answered);
    if counted != answered {
        problems.push(format!(
            "the program counts {counted:#?}\nthe engine {answered:#?}"
        ));
    }
    match problems.is_empty() {
        true => Ok(()),
        false => Err(format!("## {}\n{}", scene.name, problems.join("\n\n"))),
    }
}

fn send(request: &Request, url: &str, headers: &[(&str, String)]) -> Option<Answer> {
    let headers: Vec<(&str, &str)> = headers.iter().map(|(n, v)| (*n, v.as_str())).collect();
    let Some(rest) = url.strip_prefix("http://") else {
        return secure(request.protocol, request.method, url, &headers);
    };
    let (authority, path) = rest.split_once('/').expect("a path");
    let (_, port) = authority.rsplit_once(':').expect("a port");
    let mut text = format!("{} /{path} HTTP/1.1\r\n", request.method);
    if !headers.iter().any(|(name, _)| *name == "Host") {
        text.push_str(&format!("Host: {authority}\r\n"));
    }
    for (name, value) in &headers {
        text.push_str(&format!("{name}: {value}\r\n"));
    }
    text.push_str("\r\n");
    // As many bytes of body as the request says it has.
    let length = headers.iter().find(|(name, _)| *name == "Content-Length");
    if let Some(length) = length.and_then(|(_, length)| length.parse().ok()) {
        text.push_str(&"b".repeat(length));
    }
    plain(port.parse().unwrap(), &text)
}

/// The checks of auth steps that a trace foresees.
fn checks(traced: &Value) -> impl Iterator<Item = &Value> {
    let events = traced["events"].as_array().into_iter().flatten();
    events.filter(|event| checks_who(&event["did"]))
}

fn checks_who(did: &Value) -> bool {
    did["kind"] == "forwardAuth" || did["kind"] == "basicAuth"
}

fn asks_for_login(traced: &Value) -> bool {
    checks(traced).any(|check| check["did"]["kind"] == "basicAuth")
}

/// The port of the auth server that a check asks.
fn asked(map: &Value, check: &Value) -> u16 {
    let mut origins = map["origins"].as_array().unwrap().iter();
    let server = origins.find(|origin| origin["id"] == check["did"]["origin"]);
    server.unwrap()["port"].as_u64().unwrap() as u16
}

fn pairs(fields: &Value) -> Vec<(String, String)> {
    let text = |value: &Value| value.as_str().unwrap().to_owned();
    let fields = fields.as_array().unwrap().iter();
    fields
        .map(|pair| (text(&pair[0]).to_ascii_lowercase(), text(&pair[1])))
        .collect()
}

fn compare(
    map: &Value,
    traced: &Value,
    answer: Option<&Answer>,
    seen: &[(u16, String)],
    quiet: u16,
    wrong: &mut Vec<String>,
) {
    let mut differ = |what: &str, program: &dyn std::fmt::Debug, engine: &dyn std::fmt::Debug| {
        wrong.push(format!(
            "{what}: the program {program:?}, the engine {engine:?}"
        ));
    };
    let error = &traced["error"];
    let last = match error.is_null() {
        true => &traced["outcome"],
        false => &error["outcome"],
    };
    let response = &traced["response"];
    let status = match response["from"].as_str() {
        Some("origin") => Some(200),
        Some(_) => response["status"].as_u64(),
        None => last["status"].as_u64(),
    };
    let real = answer.map(|answer| u64::from(answer.status));
    if status != real {
        differ("status", &real, &status);
    }

    // What the auth servers and the origins got: each check that reached one, then each attempt that reached one, of the main route and the error's.
    let mut expected: Vec<(Option<u16>, String)> = checks(traced)
        .filter(|check| !check["did"]["answer"].is_null())
        .map(|check| {
            let raw = check["did"]["ask"]["raw"].as_str().unwrap();
            (Some(asked(map, check)), raw.to_owned())
        })
        .collect();
    for outcome in [&traced["outcome"], &error["outcome"]] {
        let Some(raw) = outcome["upstream"]["raw"].as_str() else {
            continue;
        };
        let attempts = outcome["attempts"].as_array().unwrap();
        if attempts
            .last()
            .is_some_and(|attempt| attempt["refused"] == false)
        {
            let port = outcome["url"].as_str();
            let port = port.map(|url| url.rsplit_once(':').unwrap().1.parse().unwrap());
            expected.push((port, raw.to_owned()));
        }
    }
    let same = expected.len() == seen.len()
        && expected
            .iter()
            .zip(seen)
            .all(|((port, head), (at, got))| head == got && port.is_none_or(|port| port == *at));
    if !same {
        differ("upstream", &seen, &expected);
    }
    // The fields a request is said to go on with are in it, as no scene rewrites one.
    if let Some((_, head)) = seen.last().filter(|_| response["from"] == "origin") {
        for check in checks(traced).filter(|check| check["did"]["result"] == "passed") {
            for copy in check["did"]["copies"].as_array().unwrap() {
                let (name, value) = (copy["name"].as_str().unwrap(), copy["value"].as_str());
                let there = match value {
                    Some(value) => head.contains(&format!("\r\n{name}: {value}\r\n")),
                    None => !head.contains(&format!("\r\n{name}: ")),
                };
                if !there {
                    differ("copied", &head, copy);
                }
            }
        }
    }

    let Some(answer) = answer.filter(|_| response["headers"].is_array()) else {
        return;
    };
    if let Some(body) = last["body"].as_str()
        && response["compressed"] == false
        && body != answer.body
        && !answer.body.is_empty()
    {
        differ("body", &answer.body, &body);
    }
    let mut expected = pairs(&response["headers"]);
    if response["from"] == "origin" {
        let quiet = last["url"]
            .as_str()
            .is_some_and(|url| url.ends_with(&format!(":{quiet}")));
        for (name, value) in headers(quiet) {
            let removed = response["removes"].as_array().unwrap().iter();
            let mut removed = removed.filter_map(Value::as_str);
            if !removed.any(|n| n.eq_ignore_ascii_case(name))
                && !expected.iter().any(|(n, _)| n == *name)
            {
                expected.push(((*name).to_owned(), (*value).to_owned()));
            }
        }
    }
    // What the protocol layer writes, and what only the file itself could tell.
    const UNTOLD: [&str; 7] = [
        "date",
        "content-length",
        "transfer-encoding",
        "connection",
        "etag",
        "last-modified",
        "content-range",
    ];
    let mut got = answer.headers.clone();
    got.retain(|(name, _)| !UNTOLD.contains(&name.as_str()));
    got.sort();
    expected.sort();
    if got != expected {
        differ("headers", &got, &expected);
    }
}

/// What the trace says of the cache in words is what `Cache-Status` says.
fn cached(traced: &Value, answer: Option<&Answer>, wrong: &mut Vec<String>) {
    let cache = &traced["outcome"]["cache"];
    let status = answer.and_then(|answer| {
        let mut fields = answer.headers.iter();
        fields.find(|(name, _)| name == "cache-status")
    });
    let Some((_, status)) = status.filter(|_| cache.is_object()) else {
        return;
    };
    let stored = status.contains("; stored");
    let ttl = status
        .split("; ")
        .find_map(|part| part.strip_prefix("ttl="));
    let ttl: Option<u64> = ttl.map(|ttl| ttl.parse().unwrap());
    let bypassed = status.contains("; fwd=") && cache["result"] == "bypass";
    let method = status.contains("fwd=method") || status.contains("fwd=bypass");
    if cache["stored"] != stored
        || stored && cache["fresh"]["ttl"].as_u64() != ttl
        || cache["reason"].is_null() != stored
        || bypassed != method
    {
        wrong.push(format!("cache: the program {status:?}, the engine {cache}"));
    }
}

/// The `route` label of a request: the nearest name around the step that answered, or that
/// raised the error an error route answered. `None` when no step did.
fn route(map: &Value, traced: &Value) -> Option<String> {
    let last = traced["events"].as_array()?.last()?;
    let did = &last["did"];
    let refuses = did["kind"] == "limit" || checks_who(did);
    if did["kind"] != "answer" && !(refuses && did.get("refused").is_some()) {
        return None;
    }
    Some(name_at(map, last["step"].as_str()?))
}

/// The nearest name around a step.
fn name_at(map: &Value, step: &str) -> String {
    let mut found = String::new();
    for site in map["sites"].as_array().unwrap() {
        walk(&site["steps"], step, &mut found);
    }
    found
}

fn walk(steps: &Value, wanted: &str, name: &mut String) {
    for step in steps.as_array().unwrap() {
        let id = step["id"].as_str().unwrap();
        if wanted == id || wanted.starts_with(&format!("{id}/")) {
            if let Some(own) = step["name"].as_str() {
                *name = own.to_owned();
            }
            walk(&step["steps"], wanted, name);
        }
    }
}

/// The program's own counts of requests, of what its cache made of them and of checks, once it has counted
/// as many as `answered` has. Its workers publish their counts within a second.
fn counted(port: u16, answered: &BTreeMap<String, u64>) -> BTreeMap<String, u64> {
    let wanted: u64 = answered.values().sum();
    let mut counts = BTreeMap::new();
    for _ in 0..30 {
        let page = plain(port, "GET /metrics HTTP/1.1\r\nHost: m\r\n\r\n").expect("the metrics");
        counts = page
            .body
            .lines()
            .filter(|line| {
                line.starts_with("upstreamer_requests_total{")
                    || line.starts_with("upstreamer_cache_requests_total{")
                    || line.starts_with("upstreamer_auth_checks_total{")
            })
            .filter_map(|line| line.rsplit_once(' '))
            .map(|(labels, count)| (labels.to_owned(), count.parse().unwrap()))
            .filter(|(labels, count)| *count > 0 && !labels.contains("site=\"metrics\""))
            .collect();
        if counts.values().sum::<u64>() >= wanted {
            break;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    counts
}

#[test]
fn a_cache_on_disk_makes_no_difference_to_a_request() {
    let scenes = scenes();
    let scene = scenes.iter().find(|scene| scene.name == CACHED).unwrap();
    let here = |text: &str| {
        let ports = PORTS.iter().zip(8000..);
        ports.fold(text.to_owned(), |text, (name, port)| {
            text.replace(&format!("@{name}@"), &port.to_string())
        })
    };
    let mut config = scene.config.clone();
    config["version"] = 1.into();
    config["listen"] = json!({ "http": ["127.0.0.1:8000"], "https": ["127.0.0.1:8001"] });
    config["acme"] = json!({ "stateDirectory": "/acme" });
    let in_memory = here(&config.to_string());
    config["cache"] = json!({ "path": "/cache", "size": "10GiB", "memory": "1GiB" });
    let on_disk = here(&config.to_string());
    let map = |text: &str| inspect(text, "json", &BTreeMap::new())["map"]["cache"].clone();
    assert_eq!(map(&in_memory)["disk"], Value::Null);
    assert_eq!(map(&on_disk)["size"], 10_u64 << 30);
    assert_eq!(
        map(&on_disk)["disk"],
        json!({ "path": "/cache", "memory": 1 << 30 })
    );
    for request in &scene.requests {
        let headers: Vec<_> = request.headers.iter().map(|(n, v)| [*n, *v]).collect();
        let asked = json!({
            "method": request.method, "url": here(request.url), "protocol": request.protocol,
            "headers": headers, "client": "127.0.0.1",
        });
        let of = |text: &str| trace(text, "json", &asked, &BTreeMap::new(), 1_800_000_000);
        assert_eq!(of(&in_memory)["ok"], true);
        assert_eq!(of(&in_memory), of(&on_disk), "{asked}");
    }
}

#[test]
fn requests_go_where_the_program_sends_them() {
    all(&scenes(), plays);
}
