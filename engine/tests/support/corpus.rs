//! Broken and doubtful configs, one per kind of mistake the program knows.

use super::site;
use serde_json::{Value, json};

/// `wonderland`, by `htpasswd`.
pub const BCRYPT: &str = "$2y$04$lHu7JztbA9QsvP9v6rLnquMMxWZSeG3OZpVlMlTmLNw4xq2ltGi0q";
/// `password`, by the reference implementation of argon2.
pub const ARGON2: &str =
    "$argon2id$v=19$m=256,t=2,p=1$c29tZXNhbHQ$nf65EOgLrQMR/uIPnA4rEsF5h7TKyQwu9U1bMCHGi/4";

pub struct Case {
    pub name: String,
    /// `toml` or `json`.
    pub format: &'static str,
    pub text: String,
    /// Files beside the config. `@dir@` in the config and in these is their directory.
    pub files: Vec<(&'static str, String)>,
}

fn case(name: &str, format: &'static str, text: impl Into<String>) -> Case {
    Case {
        name: name.to_owned(),
        format,
        text: text.into(),
        files: Vec::new(),
    }
}

/// Every case. Most are written as the document of a config, and tried in both syntaxes.
pub fn cases() -> Vec<Case> {
    let mut cases = Vec::new();
    for (name, document) in documents() {
        let json = serde_json::to_string_pretty(&document).unwrap();
        let toml = upstreamer_playground::convert(&json, "json");
        if let Some(toml) = toml["text"].as_str() {
            cases.push(case(name, "toml", toml));
        }
        cases.push(case(name, "json", json));
    }
    cases.extend(texts());
    cases.extend(included());
    cases
}

/// Texts that are no documents, or whose spelling is the mistake.
fn texts() -> Vec<Case> {
    let site = "version = 1\n\n[[sites]]\nname = \"a\"\nhosts = [\"a.example\"]\n";
    vec![
        case("an empty file", "toml", ""),
        case("an empty json file", "json", ""),
        case(
            "a table without its bracket",
            "toml",
            "version = 1\n[[sites]\n",
        ),
        case(
            "a string without its quote",
            "toml",
            "version = 1\nname = \"a\n",
        ),
        case(
            "a key twice",
            "toml",
            "version = 1\nversion = 1\nsites = []\n",
        ),
        case(
            "a table twice",
            "toml",
            "version = 1\nsites = []\n[listen]\n[listen]\n",
        ),
        case(
            "a time without a zone",
            "toml",
            format!("{site}\n[[sites.routes]]\nwhen.after = 2026-12-01T00:00:00\nerror = 404\n"),
        ),
        case(
            "a number that is none",
            "toml",
            "version = nan\nsites = []\n",
        ),
        case(
            "a trailing comma",
            "json",
            "{\"version\": 1, \"sites\": [],}",
        ),
        case(
            "text after the document",
            "json",
            "{\"version\": 1, \"sites\": []} x",
        ),
        case("an open object", "json", "{\"version\": 1,\n \"sites\": ["),
        case(
            "a control byte in a string",
            "json",
            "{\"version\": 1, \"sites\": [\"\u{1}\"]}",
        ),
        case("nested too deep", "json", "[".repeat(200)),
        case(
            "nested too deep",
            "toml",
            format!("a = {}", "[".repeat(200)),
        ),
        case("a list for a document", "json", "[]"),
        case(
            "letters beyond ASCII",
            "toml",
            format!(
                "{site}\n# é ü 漢字\n[[sites.routes]]\nname = \"é\"\nrespond = {{ stauts = 1 }}\n"
            ),
        ),
        case(
            "a header block after its step",
            "toml",
            format!(
                "{site}\n[[sites.routes]]\nname = \"api\"\n[sites.routes.when]\npath = \"api/*\"\n\
             [sites.routes.proxy]\nto = \"http://127.0.0.1:1/x\"\n"
            ),
        ),
    ]
}

fn included() -> Vec<Case> {
    let main = site(json!([{ "name": "in", "include": "@dir@/part.json" }, { "error": 410 }]));
    let with = |name: &str, part: &str| Case {
        files: vec![("part.json", part.to_owned())],
        ..case(name, "json", serde_json::to_string_pretty(&main).unwrap())
    };
    let mut cases = vec![
        with(
            "a fragment that is right",
            r#"{"fragment":1,"routes":[{"set":{"a":"1"}}]}"#,
        ),
        with(
            "a fragment of another version",
            r#"{"fragment":2,"routes":[]}"#,
        ),
        with("a fragment with a typo", "{\"fragment\":1,\n\"routs\":[]}"),
        with("a fragment that is no document", "{\"fragment\":1,"),
        with(
            "a mistake in a fragment",
            r#"{"fragment":1,"routes":[{"name":"x","rewrite":"{nope}"}]}"#,
        ),
        with(
            "an include of itself",
            r#"{"fragment":1,"routes":[{"include":"@dir@/part.json"}]}"#,
        ),
        with(
            "a fragment that always answers",
            r#"{"fragment":1,"routes":[{"error":404},{"error":403}]}"#,
        ),
        with(
            "a header in the site and its fragment",
            r#"{"fragment":1,"headers":{"X-A":"1","x-a":"2"},"routes":[]}"#,
        ),
        with(
            "error routes in a fragment",
            r#"{"fragment":1,"routes":[],"errors":[{"status":[200],"routes":[{"limit":{"rate":"1/s"}}]}]}"#,
        ),
    ];
    let toml = site(json!([{ "include": "@dir@/part.toml", "when": { "path": "/x" } }]));
    cases.push(Case {
        files: vec![(
            "part.toml",
            "fragment = 1\n\n[[routes]]\nname = \"deep\"\nerror = 200\n".to_owned(),
        )],
        ..case("a mistake in a toml fragment", "json", toml.to_string())
    });
    let main = site(json!([{ "basicAuth": { "usersFile": "@dir@/users" } }, { "error": 410 }]));
    let users = |name: &str, users: &str| Case {
        files: vec![("users", users.replace("HASH", BCRYPT))],
        ..case(name, "json", serde_json::to_string_pretty(&main).unwrap())
    };
    cases.extend([
        users(
            "users in a file",
            "\u{feff}# people\n\nzoe:HASH\r\nan na:HASH  \n",
        ),
        users("a file without users", "# nobody\n"),
        users(
            "mistakes in a file of users",
            "a:HASH\nHASH\n:HASH\nb:hunter2\nHASH:c\n b:HASH\na:HASH",
        ),
        users("a user twice in a file", "a:HASH\nb:HASH\na:HASH"),
    ]);
    cases
}

/// A config of one TLS site.
fn tls(tls: Value) -> Value {
    json!({
        "version": 1,
        "sites": [{ "name": "a", "hosts": ["a.example"], "tls": tls }],
    })
}

fn proxy(proxy: Value) -> Value {
    site(json!([{ "name": "p", "proxy": proxy }]))
}

fn documents() -> Vec<(&'static str, Value)> {
    let answer = json!({ "error": 404 });
    let when = |when: Value| site(json!([{ "when": when, "error": 404 }, { "error": 404 }]));
    let limit = |limit: Value| site(json!([{ "limit": limit }, { "error": 404 }]));
    let max_body = |max: Value| site(json!([{ "maxBody": max }, { "proxy": "http://a:1" }]));
    let top = |key: &str, value: Value| {
        let mut config = site(json!([{ "error": 404 }]));
        config[key] = value;
        config
    };
    let sites = |sites: Value| json!({ "version": 1, "sites": sites });
    let kube = |source: Value| proxy(json!({ "to": { "kubernetes": source } }));
    let two = json!(["http://127.0.0.1:1", "http://127.0.0.1:2"]);
    let cached = |cache: Value| proxy(json!({ "to": "http://a:1", "cache": cache }));
    let asked = |more: Value| {
        let mut step = json!({ "to": "http://127.0.0.1:9/check" });
        for (key, value) in more.as_object().unwrap() {
            step[key] = value.clone();
        }
        site(json!([{ "name": "login", "forwardAuth": step }, { "proxy": "http://a:1" }]))
    };
    let locked = |step: Value| {
        site(json!([{ "name": "login", "basicAuth": step }, { "proxy": "http://a:1" }]))
    };
    let users = |users: Value| locked(json!({ "users": users }));
    let locked_with = |key: &str, value: Value| {
        let mut step = json!({ "users": { "alice": BCRYPT } });
        step[key] = value;
        locked(step)
    };
    let store = |settings: Value, cache: Value| {
        let mut config = cached(cache);
        config["cache"] = settings;
        config
    };
    vec![
        // The document.
        ("no version", json!({ "sites": [] })),
        ("another version", json!({ "version": 2, "sites": [] })),
        ("no sites", json!({ "version": 1 })),
        ("an unknown key", top("sties", json!([]))),
        (
            "a version that is a string",
            json!({ "version": "1", "sites": [] }),
        ),
        ("too many workers", top("workers", json!(70000))),
        (
            "an address without a port",
            top("listen", json!({ "http": ["0.0.0.0"] })),
        ),
        (
            "too many header fields",
            top("limits", json!({ "maxHeaderFields": 257 })),
        ),
        (
            "a duration without a unit",
            top("timeouts", json!({ "header": "10" })),
        ),
        (
            "a duration that is a number",
            top("timeouts", json!({ "keepAlive": 10 })),
        ),
        // Sites.
        ("a site without a name", sites(json!([{ "hosts": ["a"] }]))),
        (
            "a site without hosts",
            sites(json!([{ "name": "a", "hosts": [] }])),
        ),
        (
            "a host with a port",
            sites(json!([{ "name": "a", "hosts": ["a.example:80"] }])),
        ),
        (
            "a star inside a host",
            sites(json!([{ "name": "a", "hosts": ["a.*.example"] }])),
        ),
        (
            "a host on two sites",
            sites(json!([
                { "name": "a", "hosts": ["a.example"], "routes": [answer] },
                { "name": "b", "hosts": ["b.example", "A.example"], "routes": [answer] },
            ])),
        ),
        (
            "a host on a site and a redirect",
            sites(json!([
                { "name": "a", "hosts": ["a.example"], "tls": { "cert": "/c", "key": "/k" } },
                { "name": "b", "hosts": ["a.example"], "routes": [answer] },
            ])),
        ),
        (
            "a relative access log",
            sites(json!([
                { "name": "a", "hosts": ["a"], "accessLog": "access.log" },
            ])),
        ),
        (
            "a framing header",
            sites(json!([
                { "name": "a", "hosts": ["a"], "headers": { "Transfer-Encoding": "chunked" } },
            ])),
        ),
        (
            "a header name with a space",
            sites(json!([
                { "name": "a", "hosts": ["a"], "headers": { "X A": "1" } },
            ])),
        ),
        (
            "a header that is true",
            sites(json!([
                { "name": "a", "hosts": ["a"], "headers": { "X-A": true } },
            ])),
        ),
        (
            "a header value with a line feed",
            sites(json!([
                { "name": "a", "hosts": ["a"], "headers": { "X-A": "1\n2" } },
            ])),
        ),
        (
            "a list for a host",
            sites(json!([{ "name": "a", "hosts": "a.example" }])),
        ),
        // TLS.
        ("tls without a certificate", tls(json!({}))),
        ("tls without a key", tls(json!({ "cert": "/c" }))),
        (
            "tls with files and acme",
            tls(json!({
                "cert": "/c", "key": "/k", "acme": { "email": "a@a.example" },
            })),
        ),
        (
            "a preload without a year",
            tls(json!({
                "cert": "/c", "key": "/k", "hsts": { "preload": true },
            })),
        ),
        (
            "an hsts that is a number",
            tls(json!({ "cert": "/c", "key": "/k", "hsts": 1 })),
        ),
        (
            "acme without an address",
            tls(json!({ "acme": { "email": "nobody" } })),
        ),
        (
            "acme with a relative directory",
            tls(json!({
                "acme": { "email": "a@a.example", "directory": "example.com" },
            })),
        ),
        (
            "acme with an unknown challenge",
            tls(json!({
                "acme": { "email": "a@a.example", "challenge": "dns-01" },
            })),
        ),
        (
            "acme for a wildcard",
            sites(json!([{
                "name": "a", "hosts": ["*.a.example"], "tls": { "acme": { "email": "a@a.example" } },
            }])),
        ),
        (
            "acme for an address",
            sites(json!([{
                "name": "a", "hosts": ["192.0.2.1"], "tls": { "acme": { "email": "a@a.example" } },
            }])),
        ),
        (
            "acme without an http address",
            json!({
                "version": 1, "listen": { "http": [] },
                "sites": [{
                    "name": "a", "hosts": ["a.example"], "tls": { "acme": { "email": "a@a.example" } },
                }],
            }),
        ),
        (
            "acme with a relative state directory",
            json!({
                "version": 1, "acme": { "stateDirectory": "state" },
                "sites": [{
                    "name": "a", "hosts": ["a.example"], "tls": { "acme": { "email": "a@a.example" } },
                }],
            }),
        ),
        (
            "two sites with one certificate name",
            json!({
                "version": 1,
                "sites": [
                    {
                        "name": "a", "hosts": ["a.example"], "listen": ["127.0.0.1:1"],
                        "tls": { "acme": { "email": "a@a.example" } },
                    },
                    {
                        "name": "b", "hosts": ["a.example", "b.example"], "listen": ["127.0.0.1:2"],
                        "tls": { "acme": { "email": "a@a.example" } },
                    },
                ],
            }),
        ),
        // Trusted proxies.
        (
            "no trusted proxy",
            top(
                "trustedProxies",
                json!({ "from": [], "header": "X-Real-IP" }),
            ),
        ),
        (
            "bits past a prefix",
            top(
                "trustedProxies",
                json!({
                    "from": ["cloudflare", "10.0.0.1/8", "x"], "header": "X-Real-IP",
                }),
            ),
        ),
        (
            "a prefix that is too long",
            top(
                "trustedProxies",
                json!({
                    "from": ["10.0.0.0/40"], "header": "Forwarded",
                }),
            ),
        ),
        (
            "every peer trusted",
            top(
                "trustedProxies",
                json!({
                    "from": ["0.0.0.0/0"], "header": "X-Forwarded-For",
                }),
            ),
        ),
        // Steps.
        ("a step without an action", site(json!([{ "name": "x" }]))),
        (
            "a step with two actions",
            site(json!([{ "error": 404, "rewrite": "/" }])),
        ),
        (
            "a misspelt action",
            site(json!([{ "proxi": "http://127.0.0.1:1" }])),
        ),
        (
            "a step after one that answers",
            site(json!([
                { "name": "all", "respond": { "body": "x" } }, { "error": 404 },
            ])),
        ),
        (
            "a firstOf after its fallback",
            site(json!([
                { "firstOf": [{ "set": { "a": "1" } }, { "when": { "path": "/a" }, "error": 404 }] },
            ])),
        ),
        (
            "a var without a name",
            site(json!([{ "set": { "": "1" } }])),
        ),
        (
            "a var nobody set",
            site(json!([
                { "headers": { "X-A": "{vars.a}" } }, { "set": { "a": "{vars.a}" } }, { "error": 404 },
            ])),
        ),
        (
            "a rewrite to no path",
            site(json!([{ "rewrite": "index.html" }])),
        ),
        (
            "a prefix that is a pattern",
            site(json!([{ "stripPrefix": "/api/*" }])),
        ),
        (
            "tryFiles without a path",
            site(json!([{ "tryFiles": { "root": "/srv", "paths": [] } }])),
        ),
        (
            "a relative root",
            site(json!([{ "files": { "root": "srv" } }])),
        ),
        (
            "an etag sidecar without its dot",
            site(json!([
                { "files": { "root": "/srv", "etagSidecar": "etag" } },
            ])),
        ),
        (
            "an index with a slash",
            site(json!([
                { "files": { "root": "/srv", "index": ["a/index.html"] } },
            ])),
        ),
        (
            "an unknown encoding",
            site(json!([{ "encode": ["deflate"] }])),
        ),
        (
            "a status out of range",
            site(json!([{ "respond": { "status": 199 } }])),
        ),
        (
            "a redirect that is none",
            site(json!([{ "redirect": { "to": "/a", "status": 200 } }])),
        ),
        (
            "a redirect to nowhere",
            site(json!([{ "redirect": { "to": "", "status": 302 } }])),
        ),
        (
            "a redirect without a status",
            site(json!([{ "redirect": { "to": "/a" } }])),
        ),
        ("an error that is none", site(json!([{ "error": 302 }]))),
        (
            "a relative include",
            site(json!([{ "include": "part.json" }])),
        ),
        (
            "an error route for a success",
            json!({
                "version": 1,
                "sites": [{
                    "name": "a", "hosts": ["a"],
                    "errors": [{ "status": [404, 200], "routes": [{ "error": 404 }] }],
                }],
            }),
        ),
        // Templates.
        ("a brace alone", site(json!([{ "rewrite": "/}" }]))),
        ("a brace left open", site(json!([{ "rewrite": "/{path" }]))),
        (
            "an unknown placeholder",
            site(json!([{ "respond": { "body": "{hots}" } }])),
        ),
        (
            "a placeholder without its key",
            site(json!([{ "respond": { "body": "{query.}" } }])),
        ),
        (
            "a header placeholder that is none",
            site(json!([
                { "respond": { "body": "{header.a b}" } },
            ])),
        ),
        (
            "a group without a regex",
            site(json!([{ "rewrite": "/{re.1}" }])),
        ),
        (
            "a group the regex lacks",
            site(json!([
                { "when": { "pathRegex": "^/(a)" }, "rewrite": "/{re.2}" },
            ])),
        ),
        (
            "a group of two regexes",
            site(json!([{
                "when": { "pathRegex": "^/(a)", "value": "{host}", "regex": "(b)" },
                "rewrite": "/{re.1}",
            }])),
        ),
        (
            "a group that is no number",
            site(json!([{ "rewrite": "/{re.x}" }])),
        ),
        (
            "an error outside its route",
            site(json!([
                { "respond": { "body": "{err.status_code}" } },
            ])),
        ),
        // Matchers.
        (
            "a path without its slash",
            when(json!({ "path": ["/ok", "api/*"] })),
        ),
        (
            "a regex that is broken",
            when(json!({ "pathRegex": "^/(a" })),
        ),
        (
            "a regex with a look-ahead",
            when(json!({ "headerRegex": { "Accept": "(?=x)" } })),
        ),
        ("a method with a space", when(json!({ "method": "GET /" }))),
        (
            "a header matcher that is no name",
            when(json!({ "header": { "a b": "c" } })),
        ),
        ("a value without a test", when(json!({ "value": "{host}" }))),
        ("a test without a value", when(json!({ "in": ["a"] }))),
        (
            "a value with two tests",
            when(json!({ "value": "{host}", "in": ["a"], "regex": "a" })),
        ),
        (
            "a matcher that never holds",
            when(json!({ "value": "a", "in": ["b"] })),
        ),
        (
            "a time that is none",
            when(json!({ "after": "2026-13-01T00:00:00Z" })),
        ),
        ("an unknown matcher", when(json!({ "paths": "/a" }))),
        (
            "a mistake deep in a matcher",
            when(json!({
                "any": [{ "path": "/a" }, { "none": [{ "all": [{ "path": "b" }] }] }],
            })),
        ),
        // Limits.
        ("a rate without a unit", limit(json!({ "rate": "10" }))),
        ("a rate of nothing", limit(json!({ "rate": "0/s" }))),
        (
            "a rate beyond counting",
            limit(json!({ "rate": "4000000/s" })),
        ),
        (
            "a burst of nothing",
            limit(json!({ "rate": "1/s", "burst": 0 })),
        ),
        (
            "a burst of months",
            limit(json!({ "rate": "1/h", "burst": 721 })),
        ),
        (
            "too many keys",
            limit(json!({ "rate": "1/s", "keys": 16777217 })),
        ),
        (
            "a key that reads a group",
            limit(json!({ "rate": "1/s", "key": "{re.1}" })),
        ),
        (
            "a key that is empty",
            limit(json!({ "rate": "1/s", "key": "" })),
        ),
        (
            "a limit in an error route",
            json!({
                "version": 1,
                "sites": [{
                    "name": "a", "hosts": ["a"],
                    "errors": [{ "routes": [{ "limit": { "rate": "1/s" } }] }],
                }],
            }),
        ),
        // Request body limits.
        ("a body limit of true", max_body(json!(true))),
        ("a body limit below nothing", max_body(json!(-1))),
        ("a body limit without its unit", max_body(json!("10M"))),
        ("a body limit in the wrong case", max_body(json!("10mb"))),
        ("a body limit of a fraction", max_body(json!("1.5GiB"))),
        (
            "a body limit past counting",
            max_body(json!("99999999999GiB")),
        ),
        (
            "a body limit with a field",
            max_body(json!({ "size": "1MiB" })),
        ),
        (
            "no body limit for every site",
            top("limits", json!({ "maxBody": false })),
        ),
        (
            "a body limit for every site without its unit",
            top("limits", json!({ "maxBody": "1M" })),
        ),
        (
            "a body limit in an error route",
            json!({
                "version": 1,
                "sites": [{
                    "name": "a", "hosts": ["a"],
                    "errors": [{ "routes": [{ "maxBody": "1MiB" }] }],
                }],
            }),
        ),
        (
            "a body limit nothing reads",
            site(json!([{ "respond": { "body": "ok" } }, { "maxBody": "1MiB" }])),
        ),
        // Metrics.
        ("metrics anyone can read", site(json!([{ "metrics": {} }]))),
        (
            "metrics behind a limit",
            sites(json!([{
                "name": "m", "hosts": ["*"], "listen": ["127.0.0.1:9100"],
                "routes": [{ "limit": { "rate": "1/s", "key": "all" } }, { "metrics": {} }],
            }])),
        ),
        (
            "metrics with an option",
            site(json!([{ "metrics": { "path": "/metrics" } }])),
        ),
        // Origins.
        ("an origin without a scheme", proxy(json!("127.0.0.1:80"))),
        (
            "an origin with a path",
            proxy(json!("http://127.0.0.1:80/api")),
        ),
        ("an origin with a user", proxy(json!("http://u@127.0.0.1"))),
        ("an origin on port 0", proxy(json!("http://a:0"))),
        (
            "an origin that is no address",
            proxy(json!("http://[zz]:1")),
        ),
        (
            "an unknown proxy key",
            proxy(json!({ "to": "http://127.0.0.1:1", "weight": 1 })),
        ),
        ("a proxy to nobody", proxy(json!({ "to": [] }))),
        (
            "an origin twice",
            proxy(json!({ "to": ["http://a:1", "http://a:1"] })),
        ),
        (
            "weights of nothing",
            proxy(json!({ "to": [{ "url": "http://a:1", "weight": 0 }] })),
        ),
        (
            "a weight that is too large",
            proxy(json!({
                "to": [{ "url": "http://a:1", "weight": 65535 }, "http://a:2"],
            })),
        ),
        (
            "a balance for one origin",
            proxy(json!({ "to": "http://a:1", "balance": "p2c" })),
        ),
        (
            "an unknown balance",
            proxy(json!({ "to": two, "balance": "random" })),
        ),
        (
            "a hash that reads an error",
            proxy(json!({
                "to": two, "balance": { "hash": "{err.status_code}" },
            })),
        ),
        (
            "a fail status that is none",
            proxy(json!({ "to": two, "failStatuses": [502, 700] })),
        ),
        (
            "a cooldown of nothing",
            proxy(json!({
                "to": two, "health": { "passive": { "cooldown": "0s" } },
            })),
        ),
        (
            "a probe without its slash",
            proxy(json!({
                "to": two, "health": { "active": { "path": "health" } },
            })),
        ),
        (
            "a probe with every mistake",
            proxy(json!({
                "to": two,
                "health": { "active": {
                    "path": "/h", "host": "a b", "interval": "10ms", "timeout": "1ms",
                    "expect": [], "healthyAfter": 0, "unhealthyAfter": 0,
                } },
            })),
        ),
        (
            "a probe that expects no status",
            proxy(json!({
                "to": two, "health": { "active": { "path": "/h", "expect": [99] } },
            })),
        ),
        (
            "tlsSkipVerify over http",
            proxy(json!({
                "to": "http://a:1", "tlsSkipVerify": true,
            })),
        ),
        (
            "one origin with two idle timeouts",
            site(json!([
                { "when": { "path": "/a" }, "proxy": {
                    "to": "http://a:1", "timeouts": { "idle": "1s" },
                } },
                { "proxy": { "to": "http://a:1", "timeouts": { "idle": "2s" } } },
            ])),
        ),
        (
            "one origin with two probes",
            site(json!([
                { "when": { "path": "/a" }, "proxy": {
                    "to": "http://a:1", "health": { "active": { "path": "/a" } },
                } },
                { "proxy": { "to": "http://a:1", "health": { "active": { "path": "/b" } } } },
            ])),
        ),
        // Kubernetes.
        (
            "an unknown source",
            proxy(json!({ "to": { "consul": {} } })),
        ),
        (
            "a source without a namespace",
            kube(json!({ "namespace": "", "service": "a", "port": 80 })),
        ),
        (
            "a source without a service",
            kube(json!({ "namespace": "a", "port": 80 })),
        ),
        (
            "a source with both",
            kube(json!({
                "namespace": "a", "service": "b", "selector": "c=d", "port": 80,
            })),
        ),
        (
            "a source on port 0",
            kube(json!({ "namespace": "a", "service": "b", "port": 0 })),
        ),
        (
            "a source of another scheme",
            kube(json!({
                "namespace": "a", "service": "b", "port": "web", "scheme": "h2c",
            })),
        ),
        (
            "a server name over http",
            kube(json!({
                "namespace": "a", "service": "b", "port": "web", "serverName": "b.example",
            })),
        ),
        (
            "a probe of a selector",
            proxy(json!({
                "to": { "kubernetes": { "namespace": "a", "selector": "app=b", "port": "web" } },
                "health": { "active": { "path": "/h" } },
            })),
        ),
        (
            "a source that is right",
            kube(json!({
                "namespace": "a", "service": "b", "port": "web", "scheme": "https",
                "serverName": "b.example",
            })),
        ),
        // The response cache.
        (
            "a ttl for a status that is never stored",
            cached(json!({ "ttl": { "200": "1m", "500": "1s" } })),
        ),
        (
            "a ttl for no status",
            cached(json!({ "ttl": { "ok": "1s" } })),
        ),
        (
            "a ttl of a part of a second",
            cached(json!({ "ttl": "1500ms" })),
        ),
        (
            "stale times of parts of seconds",
            cached(json!({ "staleWhileRevalidate": "2500ms", "staleIfError": "1ms" })),
        ),
        ("a ttl that is a number", cached(json!({ "ttl": 60 }))),
        (
            "a ttl that is no duration",
            cached(json!({ "ttl": "soon" })),
        ),
        ("a cache that is a word", cached(json!("on"))),
        ("an unknown cache key", cached(json!({ "key": "{path}" }))),
        (
            "a by with an unknown placeholder",
            cached(json!({ "by": ["{header.X-Country}", "{country}"] })),
        ),
        ("a by that is no list", cached(json!({ "by": "{host}" }))),
        (
            "an object too large for the store",
            cached(json!({ "maxObject": "33MiB" })),
        ),
        (
            "a slice that is too small",
            cached(json!({ "slice": "63KiB" })),
        ),
        (
            "a slice above a sixteenth of the store",
            cached(json!({ "maxObject": "32MiB", "slice": "32MiB" })),
        ),
        (
            "a slice above the largest object",
            cached(json!({ "maxObject": "1MiB", "slice": "2MiB" })),
        ),
        ("a slice that is no size", cached(json!({ "slice": true }))),
        (
            "a slice of a large store on disk",
            store(
                json!({ "path": "/var/cache/upstreamer", "size": "100GiB" }),
                json!({ "maxObject": "12GiB", "slice": "6GiB" }),
            ),
        ),
        (
            "a store that is too small",
            store(json!({ "size": "7MiB" }), json!(true)),
        ),
        (
            "a largest object above an eighth of the store",
            store(json!({ "size": "64MiB", "maxObject": "9MiB" }), json!(true)),
        ),
        (
            "a step's object above an eighth of the store",
            store(json!({ "size": "64MiB" }), json!({ "maxObject": "9MiB" })),
        ),
        (
            "an unknown key of the store",
            store(json!({ "dir": "/var/cache" }), json!(true)),
        ),
        (
            "a store on disk",
            store(json!({ "path": "/var/cache/upstreamer" }), json!(true)),
        ),
        (
            "a store on disk larger than the memory of a page can be",
            store(
                json!({
                    "path": "/var/cache/upstreamer", "size": "100GiB", "memory": "5GiB",
                    "maxObject": "9GiB",
                }),
                json!({ "maxObject": "12GiB" }),
            ),
        ),
        (
            "an object above an eighth of a large store on disk",
            store(
                json!({ "path": "/var/cache/upstreamer", "size": "100GiB" }),
                json!({ "maxObject": "13GiB" }),
            ),
        ),
        (
            "a small store on disk",
            store(json!({ "path": "/x", "size": "9MiB" }), json!(true)),
        ),
        (
            "a store on disk that is too small",
            store(json!({ "path": "/x", "size": "7MiB" }), json!(true)),
        ),
        (
            "a store on disk with too little memory",
            store(json!({ "path": "/x", "memory": "7MiB" }), json!(true)),
        ),
        (
            "a store on disk with more memory than size",
            store(
                json!({ "path": "/x", "size": "8MiB", "memory": "100MiB" }),
                json!(true),
            ),
        ),
        (
            "memory for a store that is not on disk",
            store(json!({ "memory": "64MiB" }), json!(true)),
        ),
        (
            "a relative path with too little memory",
            store(json!({ "path": "cache", "memory": 1 }), json!(true)),
        ),
        (
            "an empty path of the store",
            store(json!({ "path": "" }), json!(true)),
        ),
        (
            "a path of the store that is no text",
            store(json!({ "path": true }), json!(true)),
        ),
        (
            "memory that is no size",
            store(json!({ "path": "/x", "memory": "much" }), json!(true)),
        ),
        (
            "a store on disk that no step uses",
            store(json!({ "path": "/x" }), json!(false)),
        ),
        (
            "a store that no step uses",
            store(json!({ "size": "64MiB" }), json!(false)),
        ),
        (
            "a cache in an error route",
            json!({
                "version": 1,
                "sites": [{
                    "name": "a", "hosts": ["a.example"], "routes": [],
                    "errors": [{ "routes": [
                        { "proxy": { "to": "http://a:1", "cache": true } },
                    ] }],
                }],
            }),
        ),
        (
            "a cached step with several mistakes",
            store(
                json!({ "size": "1MiB" }),
                json!({ "ttl": { "302": "1ms", "503": "1s" }, "by": ["{re.1}"] }),
            ),
        ),
        ("a cache that is right", cached(json!(true))),
        (
            "a cache with all its settings",
            store(
                json!({ "size": "64MiB", "maxObject": "2MiB" }),
                json!({
                    "ttl": { "200": "10m", "404": "5s" }, "staleWhileRevalidate": "30s",
                    "staleIfError": "24h", "by": ["{header.X-Country}"], "maxObject": "1MiB",
                    "slice": "512KiB", "statusHeader": true,
                }),
            ),
        ),
        // Auth servers.
        (
            "an auth server that is no URL",
            asked(json!({ "to": "127.0.0.1:9/check" })),
        ),
        (
            "an auth server without a host",
            asked(json!({ "to": "http:///check" })),
        ),
        (
            "an auth server with a user",
            asked(json!({ "to": "http://u@h/check" })),
        ),
        (
            "an auth server with a fragment",
            asked(json!({ "to": "http://h/a#b" })),
        ),
        (
            "an auth server with a broken escape",
            asked(json!({ "to": "http://h/%zz" })),
        ),
        (
            "an auth step without a server",
            site(json!([{ "forwardAuth": {} }])),
        ),
        (
            "an auth step that is a URL",
            site(json!([{ "forwardAuth": "http://a:1" }])),
        ),
        (
            "an unknown key of an auth step",
            asked(json!({ "cache": "1m" })),
        ),
        (
            "an unknown way to deny",
            asked(json!({ "denied": "maybe" })),
        ),
        (
            "an auth server over http whose certificate is not verified",
            asked(json!({ "tlsSkipVerify": true })),
        ),
        (
            "an auth step that does not wait",
            asked(json!({ "timeout": "0s" })),
        ),
        ("a user that is no field", asked(json!({ "user": "a b" }))),
        (
            "an auth request without a host",
            asked(json!({ "headers": { "host": false } })),
        ),
        (
            "an auth request with a hop-by-hop field",
            asked(json!({ "headers": { "Connection": "x" } })),
        ),
        (
            "an auth request with an unknown placeholder",
            asked(json!({ "headers": { "X-A": "{nope}" } })),
        ),
        (
            "copied fields that are a word",
            asked(json!({ "copyHeaders": "Remote-User" })),
        ),
        (
            "copied fields that no step may write",
            asked(json!({ "copyHeaders": [
                "a b", "Cookie", "Host", "Content_Length", "Upgrade", "X_Real_IP",
                "X-Forwarded-For", "R-U", "r_u",
            ] })),
        ),
        (
            "a map of copied fields with a mistake",
            asked(json!({ "copyHeaders": { "X-A": "a b", "X-B": "X-C" } })),
        ),
        (
            "an auth step in an error route",
            json!({
                "version": 1,
                "sites": [{
                    "name": "a", "hosts": ["a.example"], "routes": [],
                    "errors": [{ "routes": [{ "forwardAuth": { "to": "http://a/" } }] }],
                }],
            }),
        ),
        (
            "an auth server that is an origin with two idle timeouts",
            site(json!([
                { "forwardAuth": { "to": "http://a:1/check" } },
                { "when": { "path": "/a" }, "proxy": "http://a:1" },
                { "proxy": { "to": "http://a:1", "timeouts": { "idle": "5s" } } },
            ])),
        ),
        ("an auth step that is right", asked(json!({}))),
        (
            "two auth steps with all their settings",
            site(json!([
                { "when": { "path": "/key/*" }, "forwardAuth": { "to": "https://keys.example" } },
                { "name": "login", "forwardAuth": {
                    "to": "https://auth.example/verify?rd=%2F",
                    "copyHeaders": { "X-User": "Remote-User", "Authorization": "X-Token" },
                    "user": "Remote-User", "timeout": "2s", "denied": "errors",
                    "headers": { "X-Forwarded-Proto": "https", "Cookie": false },
                    "tlsSkipVerify": true,
                } },
                { "proxy": "http://a:1" },
            ])),
        ),
        // Logins.
        ("a login step without users", locked(json!({}))),
        ("a login step with no user", users(json!({}))),
        (
            "users in both places",
            locked_with("usersFile", json!("/etc/users")),
        ),
        (
            "a file of users that is not there",
            locked(json!({ "usersFile": "/nowhere/users", "userHeader": "Remote-User" })),
        ),
        (
            "a file of users with a relative path",
            locked(json!({ "usersFile": format!("alice:{BCRYPT}") })),
        ),
        (
            "a file of users that is a map",
            locked(json!({ "usersFile": { BCRYPT: 1 } })),
        ),
        ("users that are a hash", users(json!(BCRYPT))),
        ("users that are a list", users(json!([BCRYPT]))),
        ("a login step that is a hash", locked(json!(BCRYPT))),
        (
            "a hash in the place of a key",
            locked(json!({ BCRYPT: "alice" })),
        ),
        ("a hash that is a list", users(json!({ "alice": [BCRYPT] }))),
        (
            "a password that is not hashed",
            users(json!({ "alice": "hunter2", "a$b": "hunter2" })),
        ),
        (
            "hashes of other kinds",
            users(json!({
                "a": "{SHA}qUqP5cyxm6YcTAhz05Hph5gvu9M=", "b": "$apr1$tJWKqVXk$x",
                "c": ARGON2.replace("argon2id", "argon2i"), "d": BCRYPT.replace("2y", "2x"),
            })),
        ),
        (
            "broken bcrypt hashes",
            users(json!({
                "short": &BCRYPT[..59], "long": format!("{BCRYPT}."), "low": BCRYPT.replace("$04$", "$03$"),
                "sign": BCRYPT.replace("$04$", "$+4$"), "bits": format!("{}/", &BCRYPT[..59]),
                "letter": BCRYPT.replace("$04$", "$04$é"),
            })),
        ),
        (
            "bcrypt hashes that cost much",
            users(
                json!({ "most": BCRYPT.replace("$04$", "$15$"), "more": BCRYPT.replace("$04$", "$16$") }),
            ),
        ),
        (
            "broken argon2id hashes",
            users(json!({
                "version": ARGON2.replace("v=19", "v=16"), "memory": ARGON2.replace("m=256", "m=7"),
                "lanes": ARGON2.replace("p=1", "p=33"), "none": ARGON2.replace("p=1", "p=0"),
                "passes": ARGON2.replace("t=2", "t=0"), "order": ARGON2.replace("m=256,t=2", "t=2,m=256"),
                "salt": ARGON2.replace("c29tZXNhbHQ", "c2FsdA"), "sum": &ARGON2[..60],
                "more": format!("{ARGON2}$"), "many": ARGON2.replace("p=1", "p=16777216"),
            })),
        ),
        (
            "argon2id hashes that cost much",
            users(json!({
                "most": ARGON2.replace("m=256,t=2", "m=262144,t=10"),
                "memory": ARGON2.replace("m=256", "m=262145"), "passes": ARGON2.replace("t=2", "t=11"),
            })),
        ),
        (
            "names nobody can have",
            users(json!({
                "": BCRYPT, BCRYPT: BCRYPT, "$a": BCRYPT, "a:b": BCRYPT, "a ": BCRYPT,
                "a\u{7f}": BCRYPT, "a\u{200b}b": BCRYPT, "a\u{a0}b": BCRYPT,
            })),
        ),
        (
            "a realm in other letters",
            locked_with("realm", json!("caf\u{e9}")),
        ),
        (
            "a realm that is a number",
            locked_with("realm", json!(12345)),
        ),
        (
            "a name in no field",
            locked_with("userHeader", json!("a b")),
        ),
        (
            "a name in the field of the password",
            locked_with("userHeader", json!("authorization")),
        ),
        (
            "a name in a field the proxy writes",
            locked_with("userHeader", json!("X_Real_IP")),
        ),
        (
            "a password that is passed on by a word",
            locked_with("forwardAuthorization", json!("yes")),
        ),
        (
            "an unknown key of a login step",
            locked_with("cache", json!("1m")),
        ),
        (
            "a login step in an error route",
            json!({
                "version": 1,
                "sites": [{
                    "name": "a", "hosts": ["a.example"], "routes": [],
                    "errors": [{ "routes": [{ "basicAuth": { "users": { "alice": BCRYPT } } }] }],
                }],
            }),
        ),
        (
            "a login step that is right",
            users(json!({ "alice": BCRYPT, "bob": ARGON2, "jos\u{e9} m": BCRYPT, "a$b": BCRYPT })),
        ),
        (
            "a login step with all its settings",
            locked(json!({
                "users": { "alice": BCRYPT }, "realm": "the \"admin\" area",
                "userHeader": "Remote-User", "forwardAuthorization": true,
            })),
        ),
        // Several at once, and none.
        (
            "mistakes in three places",
            json!({
                "version": 1,
                "sites": [
                    { "name": "a", "hosts": ["a:1"], "routes": [{ "error": 1 }] },
                    { "name": "b", "hosts": [], "routes": [
                        { "name": "outer", "routes": [{ "name": "inner", "firstOf": [
                            { "when": { "path": "x" }, "rewrite": "y" },
                        ] }] },
                    ] },
                ],
            }),
        ),
        ("nothing to serve", json!({ "version": 1, "sites": [] })),
    ]
}
