//! Configs that use the whole router, with requests for each.

use super::corpus::{ARGON2, BCRYPT};
use serde_json::{Value, json};

/// A config and the requests to send it. In a text of either, `@dir@` is the test's directory,
/// `@http@`, `@https@` and `@own@` are ports the program may listen on, `@one@`, `@two@` and
/// `@three@` ports of origins, `@quiet@` is that of an origin that does not say how long its
/// answers are fresh, `@auth@` and `@keys@` are those of auth servers, and `@dead@` is one
/// nothing listens on. The program keeps what it stores
/// from one request to the next, and a trace is always of the first, so no two requests of a
/// scene may ask a cached step for the same thing.
#[derive(Clone)]
pub struct Scene {
    pub name: &'static str,
    pub config: Value,
    pub files: &'static [(&'static str, &'static str)],
    pub requests: Vec<Request>,
}

#[derive(Clone)]
pub struct Request {
    pub method: &'static str,
    pub url: &'static str,
    pub protocol: &'static str,
    pub headers: &'static [(&'static str, &'static str)],
    /// The statuses that auth servers answer, by the names of their ports. 200 without one.
    pub auth: &'static [(&'static str, u16)],
    /// The user whose password the client knows, or gets wrong. It has none to give without one.
    pub login: Option<(&'static str, bool)>,
}

fn get(url: &'static str) -> Request {
    with(url, &[])
}

fn with(url: &'static str, headers: &'static [(&'static str, &'static str)]) -> Request {
    Request {
        method: "GET",
        url,
        protocol: "h1",
        headers,
        auth: &[],
        login: None,
    }
}

impl Request {
    fn method(self, method: &'static str) -> Request {
        Request { method, ..self }
    }

    fn told(self, auth: &'static [(&'static str, u16)]) -> Request {
        Request { auth, ..self }
    }

    fn login(self, user: &'static str) -> Request {
        Request {
            login: Some((user, true)),
            ..self
        }
    }

    fn mistyped(self, user: &'static str) -> Request {
        Request {
            login: Some((user, false)),
            ..self
        }
    }

    fn over(self, protocol: &'static str) -> Request {
        Request { protocol, ..self }
    }
}

/// The password that the engine sends for every user, by `htpasswd`.
const MADE_UP: &str = "$2y$04$YzQi67lhDM/YuLRu0LiL3.7pSxvXmB6Qmju84tWEOscLJ1cqHFWli";

pub const PORTS: [&str; 10] = [
    "http", "https", "own", "dead", "one", "two", "three", "quiet", "auth", "keys",
];

pub fn scenes() -> Vec<Scene> {
    let mut scenes = scenes_in_memory();
    let cached = scenes.iter().find(|scene| scene.name == CACHED).unwrap();
    let mut on_disk = cached.clone();
    on_disk.name = "the response cache on disk";
    on_disk.config["cache"] = json!({ "path": "@dir@/cache", "size": "10GiB" });
    scenes.push(on_disk);
    scenes
}

/// The scene that asks the response cache for everything it does.
pub const CACHED: &str = "the response cache";

fn scenes_in_memory() -> Vec<Scene> {
    vec![
        Scene {
            name: "rewrites, variables and headers",
            config: json!({ "sites": [{
                "name": "shop", "hosts": ["shop.example", "*.shop.example"],
                "headers": { "Server": false, "X-Frame-Options": "DENY" },
                "routes": [
                    { "name": "tenant", "set": { "tenant": "{header.X-Tenant}", "first": "{host}" } },
                    { "name": "api", "when": { "path": "/api/*", "method": ["GET", "POST"] }, "routes": [
                        { "stripPrefix": "/api" },
                        { "requestHeaders": { "X-Tenant": "{vars.tenant}!", "X-Drop": false } },
                        { "headers": { "X-Served": "{vars.first} {path} {query}", "X-Powered-By": false } },
                        { "name": "api-origin", "proxy": "http://127.0.0.1:@one@" },
                    ] },
                    { "name": "user", "when": { "pathRegex": "^/u/([0-9]+)/(.*)$" }, "rewrite": "/users/{re.2}?id={re.1}" },
                    { "name": "teapot", "when": { "query": { "tea": "yes" } }, "respond": { "status": 418, "body": "{method} {uri} for {vars.tenant}" } },
                    { "name": "old", "when": { "path": "/old" }, "redirect": { "to": "https://{host}/new{?query}", "status": 301 } },
                    { "when": { "any": [{ "header": { "X-Beta": "*" } }, { "headerRegex": { "Cookie": "beta=(1|2)" } }] }, "routes": [
                        { "name": "beta", "respond": { "body": "beta" } },
                    ] },
                    { "name": "write", "when": { "none": [{ "method": ["GET", "HEAD"] }] }, "error": 405 },
                    { "name": "rest", "proxy": { "to": "http://127.0.0.1:@two@", "headers": { "X-Edge": "{scheme} {remote_host} {cookie.sid}", "Accept": false } } },
                ],
            }] }),
            files: &[],
            requests: vec![
                with(
                    "http://shop.example:@http@/api/v1/items?x=1&y=%20",
                    &[("X-Tenant", "acme"), ("X-Drop", "1")],
                ),
                get("http://www.shop.example:@http@/api"),
                get("http://www.shop.example:@http@/api/"),
                get("http://shop.example:@http@/u/42/cart/items?ignored=1"),
                with(
                    "http://shop.example:@http@/x?tea=yes",
                    &[("X-Tenant", "a b")],
                ),
                get("http://shop.example:@http@/x?tea=no"),
                get("http://shop.example:@http@/old?a=b"),
                get("http://shop.example:@http@/OLD"),
                with("http://shop.example:@http@/any", &[("X-Beta", "")]),
                with(
                    "http://shop.example:@http@/any",
                    &[("Cookie", "sid=9; beta=2")],
                ),
                with(
                    "http://shop.example:@http@/any",
                    &[("Cookie", "sid=9; beta=3"), ("Accept", "*/*")],
                ),
                get("http://shop.example:@http@/any").method("DELETE"),
                get("http://shop.example:@http@/any").method("HEAD"),
                get("http://shop.example:@http@/a/../b/./c//d?q"),
                get("http://shop.example:@http@/%2e%2e/%41bc%2Fd"),
                get("http://other.example:@http@/"),
                with(
                    "http://shop.example:@http@/",
                    &[("Host", "WWW.Shop.Example")],
                ),
                with(
                    "http://shop.example:@http@/",
                    &[("Transfer-Encoding", "chunked"), ("Content-Length", "3")],
                ),
                with("http://shop.example:@http@/", &[("Bad Name", "1")]),
                with(
                    "http://shop.example:@http@/ws",
                    &[
                        ("Connection", "keep-alive, X-Hop"),
                        ("X-Hop", "1"),
                        ("Keep-Alive", "5"),
                        ("TE", "trailers"),
                    ],
                ),
                get("http://shop.example:@http@/t").method("TRACE"),
                with("http://shop.example:@http@/t", &[("Max-Forwards", "0")]).method("OPTIONS"),
                with("http://shop.example:@http@/t", &[("Max-Forwards", "3")]).method("OPTIONS"),
            ],
        },
        Scene {
            name: "files, fallbacks and error routes",
            config: json!({ "sites": [{
                "name": "docs", "hosts": ["docs.example"],
                "routes": [
                    { "name": "gone", "when": { "path": "/gone" }, "error": 410 },
                    { "name": "boom", "when": { "path": "/boom" }, "error": 503 },
                    { "name": "flag", "when": { "file": { "root": "@dir@/www", "paths": ["{path}.flag"] } }, "respond": { "status": 204 } },
                    { "name": "app", "when": { "path": "/app/*" }, "routes": [
                        { "tryFiles": { "root": "@dir@/www", "paths": ["{path}", "{path}.html", "/app/index.html"] } },
                        { "name": "app-files", "files": { "root": "@dir@/www" } },
                    ] },
                    { "name": "www", "files": { "root": "@dir@/www", "precompressed": ["br", "gzip"] } },
                ],
                "errors": [
                    { "status": [404], "routes": [
                        { "headers": { "Cache-Control": "no-store" } },
                        { "rewrite": "/404.html" },
                        { "name": "missing", "files": { "root": "@dir@/errors" } },
                    ] },
                    { "status": [410], "routes": [{ "headers": { "X-Why": "{err.status_code} {err.status_text}" } }] },
                    { "routes": [{ "name": "sorry", "respond": { "body": "sorry: {err.status_code}\n" } }] },
                ],
            }] }),
            files: &[
                ("www/index.html", "<p>home</p>"),
                ("www/style.css", "a{}"),
                ("www/style.css.br", "not really br"),
                ("www/app/index.html", "<p>app</p>"),
                ("www/app/about.html", "<p>about</p>"),
                ("www/new.flag", ""),
                ("www/data.bin", "\u{0}"),
                ("errors/404.html", "<p>nothing here</p>"),
            ],
            requests: vec![
                get("http://docs.example:@http@/"),
                get("http://docs.example:@http@/style.css"),
                with(
                    "http://docs.example:@http@/style.css",
                    &[("Accept-Encoding", "gzip, br")],
                ),
                get("http://docs.example:@http@/style.css").method("HEAD"),
                get("http://docs.example:@http@/style.css").method("POST"),
                get("http://docs.example:@http@/data.bin"),
                get("http://docs.example:@http@/app"),
                get("http://docs.example:@http@/app/"),
                get("http://docs.example:@http@/app/about"),
                get("http://docs.example:@http@/app/unknown/deep"),
                get("http://docs.example:@http@/new"),
                get("http://docs.example:@http@/nope"),
                get("http://docs.example:@http@/gone"),
                get("http://docs.example:@http@/boom"),
            ],
        },
        Scene {
            name: "pools, retries and an origin that is down",
            config: json!({ "sites": [{
                "name": "pool", "hosts": ["*"],
                "routes": [
                    { "name": "hashed", "when": { "path": "/hash/*" }, "proxy": {
                        "to": ["http://127.0.0.1:@one@", { "url": "http://127.0.0.1:@two@", "weight": 3 }, "http://127.0.0.1:@three@"],
                        "balance": { "hash": "{query.k}" } } },
                    { "name": "constant", "when": { "path": "/constant" }, "proxy": {
                        "to": ["http://127.0.0.1:@one@", "http://127.0.0.1:@two@", "http://127.0.0.1:@three@"],
                        "balance": { "hash": "everyone" } } },
                    { "name": "retried", "when": { "path": "/retry" }, "proxy": {
                        "to": ["http://127.0.0.1:@dead@", "http://127.0.0.1:@one@"] } },
                    { "name": "drained", "when": { "path": "/drained" }, "proxy": {
                        "to": [{ "url": "http://127.0.0.1:@one@", "weight": 0 }, "http://127.0.0.1:@two@"], "balance": "leastRequests" } },
                    { "name": "turns", "when": { "path": "/turns" }, "proxy": {
                        "to": ["http://127.0.0.1:@one@", "http://127.0.0.1:@two@"], "balance": "roundRobin" } },
                    { "name": "dead", "proxy": "http://127.0.0.1:@dead@" },
                ],
                "errors": [{ "status": [502], "routes": [
                    { "name": "spare", "when": { "path": "/spare" }, "proxy": "http://127.0.0.1:@three@" },
                    { "name": "down", "when": { "path": "/down" }, "respond": { "status": 503, "body": "back soon" } },
                ] }],
            }] }),
            files: &[],
            requests: vec![
                get("http://a.example:@http@/hash/x?k=1"),
                get("http://a.example:@http@/hash/x?k=2"),
                get("http://a.example:@http@/hash/x?k=three"),
                get("http://a.example:@http@/hash/x?k=four"),
                get("http://a.example:@http@/hash/x?k=%C3%A9"),
                get("http://a.example:@http@/hash/x"),
                get("http://a.example:@http@/constant"),
                get("http://a.example:@http@/retry"),
                get("http://a.example:@http@/drained"),
                get("http://a.example:@http@/turns"),
                get("http://a.example:@http@/turns"),
                get("http://a.example:@http@/spare"),
                get("http://a.example:@http@/down"),
                get("http://a.example:@http@/bare"),
                with("http://a.example:@http@/down", &[("Content-Length", "0")]).method("POST"),
            ],
        },
        Scene {
            name: "limits on request bodies",
            config: json!({
                "limits": { "maxBody": 16 },
                "sites": [
                    {
                        "name": "app", "hosts": ["app.example"],
                        "routes": [
                            { "name": "more", "when": { "path": "/upload/*" }, "maxBody": "1KiB" },
                            { "name": "any", "when": { "path": "/registry/*" }, "maxBody": false },
                            { "name": "none", "when": { "path": "/empty" }, "maxBody": 0 },
                            { "name": "unread", "when": { "path": "/thanks" }, "respond": { "body": "thanks" } },
                            { "name": "main", "proxy": "http://127.0.0.1:@one@" },
                        ],
                        "errors": [{ "status": [413], "routes": [{ "name": "sorry", "respond": { "body": "too much: {err.status_code}\n" } }] }],
                    },
                    { "name": "bare", "hosts": ["bare.example"], "routes": [{ "name": "all", "proxy": "http://127.0.0.1:@one@" }] },
                ],
            }),
            files: &[],
            requests: vec![
                with("http://app.example:@http@/", &[("Content-Length", "16")]).method("POST"),
                with("http://app.example:@http@/", &[("Content-Length", "17")]).method("POST"),
                with(
                    "http://app.example:@http@/upload/x",
                    &[("Content-Length", "1024")],
                )
                .method("POST"),
                with(
                    "http://app.example:@http@/upload/x",
                    &[("Content-Length", "1025")],
                )
                .method("POST"),
                with(
                    "http://app.example:@http@/registry/x",
                    &[("Content-Length", "5000")],
                )
                .method("POST"),
                with(
                    "http://app.example:@http@/empty",
                    &[("Content-Length", "0")],
                )
                .method("POST"),
                with(
                    "http://app.example:@http@/empty",
                    &[("Content-Length", "1")],
                )
                .method("POST"),
                get("http://app.example:@http@/empty"),
                with(
                    "http://app.example:@http@/thanks",
                    &[("Content-Length", "17")],
                )
                .method("POST"),
                with("http://bare.example:@http@/", &[("Content-Length", "16")]).method("POST"),
                with("http://bare.example:@http@/", &[("Content-Length", "17")]).method("POST"),
                with(
                    "http://bare.example:@http@/",
                    &[("Content-Length", "17"), ("Max-Forwards", "0")],
                )
                .method("OPTIONS"),
            ],
        },
        Scene {
            name: "a trusted proxy in front",
            config: json!({
                "trustedProxies": { "from": ["127.0.0.0/8", "10.0.0.0/8"], "header": "X-Forwarded-For" },
                "sites": [{
                    "name": "behind", "hosts": ["behind.example"],
                    "headers": { "X-Client": "{remote_host} {remote_net} {peer_host}" },
                    "routes": [
                        { "name": "slow", "when": { "path": "/login" }, "limit": { "rate": "1/h", "burst": 1, "key": "{remote_host}" } },
                        { "name": "office", "when": { "value": "{remote_host}", "in": ["203.0.113.7"] }, "respond": { "body": "hello" } },
                        { "name": "raw", "when": { "path": "/raw" }, "proxy": { "to": "http://127.0.0.1:@one@", "clientAddressHeaders": false } },
                        { "name": "main", "proxy": "http://127.0.0.1:@one@" },
                    ],
                }],
            }),
            files: &[],
            requests: vec![
                get("http://behind.example:@http@/"),
                with(
                    "http://behind.example:@http@/",
                    &[("X-Forwarded-For", "198.51.100.1, 203.0.113.9, 10.1.1.1")],
                ),
                with(
                    "http://behind.example:@http@/",
                    &[("X-Forwarded-For", "203.0.113.7")],
                ),
                with(
                    "http://behind.example:@http@/",
                    &[
                        ("X-Forwarded-For", "2001:db8:1:2:3::4"),
                        ("X-Real-IP", "1.1.1.1"),
                        ("CF-Connecting-IP", "1.1.1.1"),
                    ],
                ),
                with(
                    "http://behind.example:@http@/",
                    &[
                        ("X-Forwarded-For", "nonsense"),
                        ("Forwarded", "for=1.1.1.1"),
                        ("X_Real_IP", "6.6.6.6"),
                    ],
                ),
                with(
                    "http://behind.example:@http@/raw",
                    &[
                        ("X-Forwarded-For", "8.8.8.8"),
                        ("True-Client-IP", "7.7.7.7"),
                        ("Forwarded", "for=1.1.1.1"),
                    ],
                ),
                with(
                    "http://behind.example:@http@/login",
                    &[("X-Forwarded-For", "8.8.4.4")],
                ),
            ],
        },
        Scene {
            name: "https, http/2 and http/3",
            config: json!({ "sites": [
                {
                    "name": "secure", "hosts": ["secure.example", "www.secure.example"],
                    "tls": { "acme": { "email": "a@secure.example", "directory": "https://127.0.0.1:@dead@/directory" } },
                    "headers": { "X-Scheme": "{scheme}" },
                    "routes": [
                        { "name": "www", "when": { "header": { "Host": "www.*" } }, "redirect": { "to": "https://secure.example{uri}", "status": 308 } },
                        { "name": "policy", "when": { "path": "/policy" }, "headers": { "Strict-Transport-Security": "max-age=1", "Alt-Svc": false } },
                        { "name": "origin", "proxy": "http://127.0.0.1:@one@" },
                    ],
                },
                { "name": "plain", "hosts": ["plain.example"], "routes": [{ "name": "hello", "respond": { "body": "plain" } }] },
                {
                    "name": "own", "hosts": ["own.example"], "listen": ["127.0.0.1:@own@"],
                    "tls": { "http3": false, "cert": "@dir@/none.pem", "key": "@dir@/none.key" },
                    "routes": [{ "name": "own-hello", "respond": { "body": "own" } }],
                },
            ] }),
            files: &[],
            requests: vec![
                get("https://secure.example:@https@/a?b=c"),
                get("https://secure.example:@https@/a?b=c").over("h2"),
                get("https://secure.example:@https@/a?b=c").over("h3"),
                with(
                    "https://secure.example:@https@/policy",
                    &[("Cookie", "a=1"), ("X-Real-IP", "1.1.1.1")],
                )
                .over("h2"),
                with(
                    "https://secure.example:@https@/policy",
                    &[("X-Upper", "Yes")],
                )
                .over("h3"),
                get("https://www.secure.example:@https@/deep/path?q=1").over("h2"),
                get("https://unknown.example:@https@/").over("h2"),
                get("https://unknown.example:@https@/").over("h3"),
                get("https://deep.www.secure.example:@https@/"),
                get("https://own.example:@https@/").over("h2"),
                get("https://own.example:@own@/").over("h2"),
                get("http://secure.example:@http@/a?b=c"),
                get("http://secure.example:@http@/.well-known/acme-challenge/none"),
                get("http://plain.example:@http@/"),
            ],
        },
        Scene {
            name: CACHED,
            config: json!({ "sites": [{
                "name": "blog", "hosts": ["blog.example"],
                "routes": [
                    { "name": "pages", "when": { "path": "/pages/*" }, "proxy": {
                        "to": "http://127.0.0.1:@quiet@",
                        "cache": {
                            "ttl": "1m", "staleWhileRevalidate": "30s", "staleIfError": "1h",
                            "statusHeader": true,
                        },
                    } },
                    { "name": "asks", "when": { "path": "/asks/*" }, "proxy": {
                        "to": "http://127.0.0.1:@quiet@", "cache": { "statusHeader": true },
                    } },
                    { "name": "missing", "when": { "path": "/missing/*" }, "proxy": {
                        "to": "http://127.0.0.1:@quiet@",
                        "cache": { "ttl": { "404": "1m" }, "statusHeader": true },
                    } },
                    { "name": "never", "when": { "path": "/never/*" }, "proxy": {
                        "to": "http://127.0.0.1:@quiet@",
                        "cache": { "ttl": "0s", "statusHeader": true },
                    } },
                    { "name": "country", "when": { "path": "/country/*" }, "proxy": {
                        "to": "http://127.0.0.1:@quiet@",
                        "headers": { "X-Country": "{header.X-Country}", "Cookie": false },
                        "cache": { "ttl": "10s", "by": ["{header.X-Plan}"], "statusHeader": true },
                    } },
                    { "name": "sliced", "when": { "path": "/sliced/*" }, "proxy": {
                        "to": "http://127.0.0.1:@quiet@",
                        "cache": { "ttl": "1m", "slice": "1MiB", "statusHeader": true },
                    } },
                    { "name": "silent", "when": { "path": "/silent/*" }, "proxy": {
                        "to": "http://127.0.0.1:@quiet@", "cache": { "ttl": "1m" },
                    } },
                    { "name": "squeezed", "when": { "path": "/squeezed/*" }, "routes": [
                        { "encode": ["gzip"] },
                        { "requestHeaders": { "X-Before": "{remote_host}" } },
                        { "headers": { "X-Path": "{path}" } },
                        { "stripPrefix": "/squeezed" },
                        { "proxy": {
                            "to": "http://127.0.0.1:@quiet@",
                            "cache": { "ttl": "1m", "statusHeader": true },
                        } },
                    ] },
                    { "name": "down", "when": { "path": "/down/*" }, "proxy": {
                        "to": "http://127.0.0.1:@dead@",
                        "cache": { "ttl": "1m", "staleIfError": "1h", "statusHeader": true },
                    } },
                    { "name": "api", "proxy": "http://127.0.0.1:@one@" },
                ],
                "errors": [
                    { "status": [502], "routes": [
                        { "name": "sorry", "when": { "path": "/down/page" }, "proxy": "http://127.0.0.1:@two@" },
                    ] },
                ],
            }, {
                "name": "safe", "hosts": ["safe.example"],
                "tls": { "acme": { "email": "a@safe.example", "directory": "https://127.0.0.1:@dead@/directory" } },
                "routes": [{ "name": "safe-pages", "proxy": {
                    "to": "http://127.0.0.1:@quiet@", "cache": { "ttl": "1m", "statusHeader": true },
                } }],
            }] }),
            files: &[],
            requests: vec![
                get("http://blog.example:@http@/pages/a?b=c"),
                with(
                    "http://blog.example:@http@/pages/cookie",
                    &[("Cookie", "sid=1")],
                ),
                with(
                    "http://blog.example:@http@/pages/authorization",
                    &[("Authorization", "Basic YTpi")],
                ),
                get("http://blog.example:@http@/pages/head").method("HEAD"),
                with(
                    "http://blog.example:@http@/pages/range",
                    &[("Range", "bytes=0-1")],
                ),
                with(
                    "http://blog.example:@http@/pages/no-store",
                    &[("Cache-Control", "no-store")],
                ),
                with(
                    "http://blog.example:@http@/pages/no-cache",
                    &[("Cache-Control", "no-cache")],
                ),
                with(
                    "http://blog.example:@http@/pages/if-none-match",
                    &[("If-None-Match", "\"x\"")],
                ),
                with(
                    "http://blog.example:@http@/pages/if-match",
                    &[("If-Match", "\"x\"")],
                ),
                with(
                    "http://blog.example:@http@/pages/if-unmodified",
                    &[("If-Unmodified-Since", "Sat, 01 Jan 2022 00:00:00 GMT")],
                ),
                with(
                    "http://blog.example:@http@/pages/body",
                    &[("Content-Length", "3")],
                ),
                with(
                    "http://blog.example:@http@/pages/encoding",
                    &[("Accept-Encoding", "gzip, br;q=0.5")],
                ),
                with(
                    "http://blog.example:@http@/pages/odd-encoding",
                    &[("Accept-Encoding", "rot13, identity;q=0")],
                ),
                with(
                    "http://blog.example:@http@/pages/a",
                    &[("Content-Length", "3")],
                )
                .method("POST"),
                get("http://blog.example:@http@/pages/a").method("DELETE"),
                get("http://blog.example:@http@/pages/options").method("OPTIONS"),
                get("https://safe.example:@https@/h2").over("h2"),
                get("https://safe.example:@https@/h3").over("h3"),
                get("http://blog.example:@http@/asks/a"),
                get("http://blog.example:@http@/missing/a"),
                get("http://blog.example:@http@/never/a"),
                with(
                    "http://blog.example:@http@/country/a",
                    &[("X-Country", "br"), ("X-Plan", "pro"), ("Cookie", "sid=1")],
                ),
                get("http://blog.example:@http@/sliced/a"),
                with(
                    "http://blog.example:@http@/sliced/range",
                    // Of another version than the origin's, so the answer is the whole file.
                    &[("Range", "bytes=2097153-"), ("If-Range", "\"x\"")],
                ),
                with(
                    "http://blog.example:@http@/sliced/no-store",
                    &[("Range", "bytes=0-1"), ("Cache-Control", "no-store")],
                ),
                get("http://blog.example:@http@/sliced/head").method("HEAD"),
                get("http://blog.example:@http@/silent/a"),
                with(
                    "http://blog.example:@http@/squeezed/a",
                    &[("Accept-Encoding", "gzip")],
                ),
                get("http://blog.example:@http@/down/page"),
                get("http://blog.example:@http@/down/other"),
                get("http://blog.example:@http@/api"),
                get("http://blog.example:@http@/pages/a").method("PUT"),
                get("http://blog.example:@http@/api/a").method("DELETE"),
            ],
        },
        Scene {
            name: "auth servers",
            config: json!({
                "sites": [
                    {
                        "name": "app", "hosts": ["app.example"],
                        "headers": { "X-Frame-Options": "DENY" },
                        "routes": [
                            { "name": "health", "when": { "path": "/healthz" }, "proxy": "http://127.0.0.1:@one@" },
                            { "headers": { "X-Before": "{path}" } },
                            { "when": { "path": "/api/*" }, "stripPrefix": "/api" },
                            { "name": "login", "forwardAuth": {
                                "to": "http://127.0.0.1:@auth@/api/check?rd=%2F",
                                "copyHeaders": ["Remote-User", "Remote-Groups", "X-Jwt"], "user": "Remote-User",
                            } },
                            { "headers": { "X-After": "{header.Remote-User}" } },
                            { "name": "none", "when": { "path": "/none" }, "error": 404 },
                            { "name": "app", "proxy": "http://127.0.0.1:@one@" },
                        ],
                    },
                    {
                        "name": "errors", "hosts": ["errors.example"],
                        "routes": [
                            { "name": "key", "when": { "header": { "X-Api-Key": "*" } }, "forwardAuth": {
                                "to": "http://127.0.0.1:@keys@", "denied": "errors",
                                "copyHeaders": { "X-Webauth-User": "X-Name", "Authorization": "X-Token" },
                                "headers": { "X-Asked": "{method} {host}{uri}", "Cookie": false, "X-Forwarded-Proto": "https" },
                            } },
                            { "name": "group", "routes": [
                                { "firstOf": [
                                    { "when": { "path": "/lan/*" }, "set": { "from": "lan" } },
                                    { "forwardAuth": { "to": "http://127.0.0.1:@auth@/verify", "denied": "errors", "copyHeaders": ["Remote-User"] } },
                                ] },
                                { "requestHeaders": { "X-From": "{vars.from}" } },
                            ] },
                            { "name": "two", "proxy": "http://127.0.0.1:@two@" },
                        ],
                        "errors": [
                            { "status": [401], "routes": [
                                { "name": "sign-in", "when": { "path": "/page/*" }, "redirect": { "to": "/sign_in?rd={uri_escaped}", "status": 302 } },
                                { "name": "refused", "respond": { "status": 401, "body": "{header.Remote-User}{header.X-Webauth-User}no" } },
                            ] },
                            { "status": [502], "routes": [{ "name": "page", "proxy": "http://127.0.0.1:@one@" }] },
                        ],
                    },
                    {
                        "name": "down", "hosts": ["down.example"],
                        "routes": [
                            { "name": "gone", "forwardAuth": { "to": "http://127.0.0.1:@dead@/", "copyHeaders": ["Remote-User"] } },
                            { "proxy": "http://127.0.0.1:@one@" },
                        ],
                        "errors": [{ "status": [502], "routes": [
                            { "name": "sorry", "respond": { "status": 503, "body": "{err.status_code}" } },
                        ] }],
                    },
                    {
                        "name": "open", "hosts": ["*"],
                        "routes": [{ "name": "open", "proxy": "http://127.0.0.1:@one@" }],
                    },
                ],
            }),
            files: &[],
            requests: vec![
                get("http://app.example:@http@/healthz").told(&[("auth", 401)]),
                get("http://app.example:@http@/a/../b%20c?x=1"),
                with(
                    "http://app.example:@http@/api/v1",
                    &[
                        ("Remote-User", "root"),
                        ("remote_groups", "wheel"),
                        ("Cookie", "sid=1"),
                        ("Accept", "*/*"),
                        ("Range", "bytes=0-1"),
                        ("If-None-Match", "\"x\""),
                        ("X-Forwarded-Uri", "/healthz"),
                        ("X-Forwarded-For", "192.0.2.9"),
                        ("X-Original-URL", "/healthz"),
                        ("Content-Length", "3"),
                        ("Content-Type", "text/plain"),
                    ],
                )
                .method("POST"),
                with("http://app.example:@http@/", &[("Content-Length", "0")]).method("POST"),
                get("http://app.example:@http@/").method("HEAD"),
                get("http://app.example:@http@/").told(&[("auth", 401)]),
                get("http://app.example:@http@/").told(&[("auth", 302)]),
                get("http://app.example:@http@/").told(&[("auth", 403)]),
                get("http://app.example:@http@/").told(&[("auth", 500)]),
                get("http://app.example:@http@/").told(&[("auth", 204)]),
                get("http://app.example:@http@/none"),
                get("http://app.example:@http@/none").told(&[("auth", 401)]),
                get("http://app.example:@http@/%2e%2e/%2e/x"),
                get("http://app.example:@http@/a%5cb"),
                get("http://app.example:@http@/a;x=%2Fb"),
                get("http://app.example:@http@//a"),
                get("http://app.example:@http@/%FF"),
                get("http://errors.example:@http@/"),
                get("http://errors.example:@http@/lan/a"),
                with(
                    "http://errors.example:@http@/a",
                    &[
                        ("X-Api-Key", "1"),
                        ("Cookie", "sid=1"),
                        ("Authorization", "Basic YTpi"),
                    ],
                ),
                with("http://errors.example:@http@/a", &[("X-Api-Key", "1")])
                    .told(&[("keys", 403)]),
                with("http://errors.example:@http@/a", &[("X-Api-Key", "1")])
                    .told(&[("auth", 401)]),
                get("http://errors.example:@http@/page/a?b=c&d").told(&[("auth", 401)]),
                get("http://errors.example:@http@/a").told(&[("auth", 302)]),
                get("http://errors.example:@http@/a").told(&[("auth", 502)]),
                get("http://down.example:@http@/a"),
                with(
                    "http://other.example:@http@/",
                    &[
                        ("Remote-User", "root"),
                        ("X-Webauth.User", "root"),
                        ("X-Other", "1"),
                    ],
                ),
            ],
        },
        Scene {
            name: "paths that origins read in several ways",
            config: json!({ "sites": [
                {
                    "name": "careful", "hosts": ["careful.example", "*.careful.example"],
                    "routes": [
                        { "headers": { "X-Path": "{path}" } },
                        { "name": "public", "when": { "path": "/public/*" }, "proxy": "http://127.0.0.1:@one@" },
                        { "name": "set", "when": { "path": "/set/*" }, "set": { "a": "1" } },
                        { "name": "first", "when": { "path": "/first*" }, "firstOf": [
                            { "when": { "pathRegex": "^/first/([a-z]+)$" }, "respond": { "body": "{re.1}" } },
                            { "when": { "path": "/first/*" }, "headers": { "X-First": "1" } },
                        ] },
                        { "name": "block", "when": { "path": "/block/*" }, "routes": [{ "headers": { "X-Block": "1" } }] },
                        { "name": "not", "when": { "none": [{ "path": "/not/*" }], "path": "/not*" }, "error": 403 },
                        { "name": "stop", "when": { "pathRegex": "^/stop/" }, "respond": { "status": 410, "body": "{path}" } },
                        { "name": "check", "when": { "path": "/bare/*" }, "forwardAuth": { "to": "http://127.0.0.1:@keys@/" } },
                        { "name": "login", "forwardAuth": { "to": "http://127.0.0.1:@auth@/", "copyHeaders": ["Remote-User"] } },
                        { "name": "strip", "when": { "path": "/strip/*" }, "stripPrefix": "/strip" },
                        { "name": "rest", "proxy": "http://127.0.0.1:@two@" },
                    ],
                },
                {
                    "name": "some", "hosts": ["some.example"],
                    "routes": [
                        { "name": "login", "when": { "path": "/admin/*" }, "forwardAuth": { "to": "http://127.0.0.1:@auth@/", "copyHeaders": ["Remote-User"] } },
                        { "name": "rest", "proxy": "http://127.0.0.1:@two@" },
                    ],
                    "errors": [{ "status": [400], "routes": [{ "name": "odd", "respond": { "status": 422, "body": "{path}" } }] }],
                },
            ] }),
            files: &[],
            requests: vec![
                get("http://careful.example:@http@/public/a%2Fb"),
                get("http://careful.example:@http@/public%2Fadmin"),
                get("http://careful.example:@http@/public;v=1/a"),
                get("http://careful.example:@http@/public%3Fa"),
                get("http://careful.example:@http@/public%23a;b"),
                get("http://careful.example:@http@/set%2Fa"),
                get("http://careful.example:@http@/set/a%2Fb"),
                get("http://careful.example:@http@/first%2Fab"),
                get("http://careful.example:@http@/first/ab;c"),
                get("http://careful.example:@http@/block%2Fa"),
                get("http://careful.example:@http@/not%2Fa"),
                get("http://careful.example:@http@/stop%2Fa"),
                get("http://careful.example:@http@/bare%2Fa"),
                get("http://careful.example:@http@/bare%2Fa").told(&[("keys", 401)]),
                get("http://careful.example:@http@/strip/a%2Fb"),
                get("http://careful.example:@http@/strip%2Fa"),
                get("http://careful.example:@http@/%2Fa"),
                get("http://careful.example:@http@/a%2Fb").told(&[("auth", 401)]),
                get("http://some.example:@http@/admin%2Fa"),
                get("http://some.example:@http@/admin/a%2Fb"),
                get("http://some.example:@http@/a%2F..%2Fb"),
                with(
                    "http://careful.example:@http@/a",
                    &[("Host", "a,b.careful.example")],
                ),
                with(
                    "http://careful.example:@http@/a",
                    &[("Host", "Careful.Example.:80")],
                ),
            ],
        },
        Scene {
            name: "auth servers over https and in front of a cache",
            config: json!({ "sites": [
                {
                    "name": "safe", "hosts": ["safe.example"], "tls": { "acme": { "email": "a@safe.example", "directory": "https://127.0.0.1:@dead@/directory" } },
                    "routes": [
                        { "name": "login", "forwardAuth": { "to": "http://127.0.0.1:@auth@/verify", "copyHeaders": ["Remote-User"] } },
                        { "name": "safe", "proxy": { "to": "http://127.0.0.1:@quiet@", "cache": { "ttl": "1m", "statusHeader": true } } },
                    ],
                },
            ] }),
            files: &[],
            requests: vec![
                get("https://safe.example:@https@/h1"),
                get("https://safe.example:@https@/h2?a=b").over("h2"),
                get("https://safe.example:@https@/h3").over("h3"),
                get("https://safe.example:@https@/no")
                    .over("h2")
                    .told(&[("auth", 401)]),
            ],
        },
        Scene {
            name: "logins",
            config: json!({ "sites": [
                {
                    "name": "app", "hosts": ["app.example"],
                    "routes": [
                        { "name": "health", "when": { "path": "/healthz" }, "respond": { "body": "fine" } },
                        { "name": "known", "when": { "header": { "Authorization": "*" } }, "headers": { "X-Known": "yes" } },
                        { "name": "login", "basicAuth": {
                            "users": { "alice": BCRYPT, "bob": MADE_UP, "carol": ARGON2, "ann b": MADE_UP },
                            "realm": "the \"app\"", "userHeader": "Remote-User",
                        } },
                        { "name": "app", "proxy": "http://127.0.0.1:@one@" },
                    ],
                    "errors": [
                        { "status": [401], "routes": [
                            { "headers": { "X-Was": "{header.Remote-User}{header.Authorization}" } },
                            { "name": "page", "when": { "path": "/page" }, "proxy": "http://127.0.0.1:@two@" },
                            { "name": "refused", "when": { "path": "/a*" }, "respond": { "status": 401, "body": "log in" } },
                        ] },
                    ],
                },
                {
                    "name": "open", "hosts": ["open.example"],
                    "routes": [
                        { "name": "first", "when": { "path": "/a*" }, "basicAuth": { "users": { "bob": MADE_UP }, "userHeader": "X-First", "forwardAuthorization": true } },
                        { "name": "second", "when": { "path": "/ab*" }, "basicAuth": { "users": { "ann": MADE_UP, "bob": MADE_UP } } },
                        { "name": "third", "when": { "path": "/abc" }, "basicAuth": { "users": { "ann": MADE_UP } } },
                        { "name": "check", "when": { "path": "/asked" }, "forwardAuth": { "to": "http://127.0.0.1:@auth@/verify", "copyHeaders": ["X-Second"] } },
                        { "name": "kept", "when": { "path": "/a/kept/*" }, "proxy": { "to": "http://127.0.0.1:@quiet@", "cache": { "ttl": "1m", "statusHeader": true } } },
                        { "name": "open", "proxy": "http://127.0.0.1:@one@" },
                    ],
                },
                {
                    "name": "filed", "hosts": ["filed.example"],
                    "routes": [
                        { "name": "login", "basicAuth": { "usersFile": "@dir@/users", "userHeader": "Remote-User" } },
                        { "name": "kept", "when": { "path": "/kept/*" }, "proxy": { "to": "http://127.0.0.1:@quiet@", "cache": { "ttl": "1m", "statusHeader": true } } },
                        { "name": "filed", "proxy": "http://127.0.0.1:@one@" },
                    ],
                },
                {
                    "name": "safe", "hosts": ["safe.example"], "tls": { "acme": { "email": "a@safe.example", "directory": "https://127.0.0.1:@dead@/directory" } },
                    "routes": [
                        { "name": "login", "basicAuth": { "users": { "bob": MADE_UP }, "userHeader": "Remote-User" } },
                        { "name": "safe", "proxy": "http://127.0.0.1:@one@" },
                    ],
                },
            ] }),
            files: &[(
                "users",
                "# made-up\nada:$2y$04$YzQi67lhDM/YuLRu0LiL3.7pSxvXmB6Qmju84tWEOscLJ1cqHFWli\n",
            )],
            requests: vec![
                get("http://app.example:@http@/healthz").login("bob"),
                get("http://app.example:@http@/"),
                get("http://app.example:@http@/").login("bob"),
                get("http://app.example:@http@/").login("ann b"),
                get("http://app.example:@http@/").mistyped("bob"),
                get("http://app.example:@http@/").login("nobody"),
                get("http://app.example:@http@/a").mistyped("alice"),
                get("http://app.example:@http@/a").method("HEAD"),
                get("http://app.example:@http@/page").mistyped("bob"),
                with(
                    "http://app.example:@http@/page",
                    &[("Remote-User", "root"), ("Remote_User", "root")],
                ),
                with(
                    "http://app.example:@http@/",
                    &[("Remote-User", "root"), ("Remote.User", "root")],
                )
                .login("bob"),
                // Logins of the visitor's own: alice:wonderland and carol:password.
                with(
                    "http://app.example:@http@/",
                    &[("Authorization", "Basic YWxpY2U6d29uZGVybGFuZA==")],
                ),
                with(
                    "http://app.example:@http@/",
                    &[("authorization", "bAsIc  Y2Fyb2w6cGFzc3dvcmQ=")],
                ),
                with(
                    "http://app.example:@http@/",
                    &[("Authorization", "Basic YWxpY2U6d29uZGVybGFuZA")],
                ),
                with(
                    "http://app.example:@http@/",
                    &[("Authorization", "Bearer YWxpY2U6d29uZGVybGFuZA==")],
                ),
                with(
                    "http://app.example:@http@/",
                    &[
                        ("Authorization", "Basic YWxpY2U6d29uZGVybGFuZA=="),
                        ("Authorization", "Basic YWxpY2U6d29uZGVybGFuZA=="),
                    ],
                ),
                with(
                    "http://app.example:@http@/",
                    &[("Authorization", "Basic YWxpY2U6")],
                )
                .mistyped("alice"),
                with("http://app.example:@http@/", &[("Content-Length", "3")])
                    .method("POST")
                    .login("bob"),
                get("http://open.example:@http@/"),
                get("http://open.example:@http@/a").login("bob"),
                get("http://open.example:@http@/a").login("ann"),
                get("http://open.example:@http@/ab").login("bob"),
                get("http://open.example:@http@/abc").login("bob"),
                get("http://open.example:@http@/asked").login("bob"),
                get("http://open.example:@http@/asked")
                    .login("bob")
                    .told(&[("auth", 403)]),
                get("http://open.example:@http@/a%2Fb").login("bob"),
                get("http://open.example:@http@/x%2F..%2Fab"),
                get("http://open.example:@http@/a/kept/1").login("bob"),
                get("http://filed.example:@http@/").login("ada"),
                get("http://filed.example:@http@/").mistyped("ada"),
                get("http://filed.example:@http@/"),
                get("http://filed.example:@http@/kept/1").login("ada"),
                get("http://filed.example:@http@/kept/2"),
                get("https://safe.example:@https@/").login("bob"),
                get("https://safe.example:@https@/a")
                    .login("bob")
                    .over("h2"),
                get("https://safe.example:@https@/b")
                    .mistyped("bob")
                    .over("h2"),
                get("https://safe.example:@https@/c")
                    .login("bob")
                    .over("h3"),
            ],
        },
        Scene {
            name: "choices, nested errors and compression",
            config: json!({ "sites": [{
                "name": "misc", "hosts": ["misc.example"],
                "routes": [
                    { "encode": ["zstd", "gzip"] },
                    { "name": "variant", "firstOf": [
                        { "when": { "path": "/a*", "header": { "X-No": "*" } }, "set": { "v": "never" } },
                        { "when": { "path": "/a*" }, "set": { "v": "first" } },
                        { "when": { "path": "/ab*" }, "set": { "v": "second" } },
                        { "set": { "v": "other" } },
                    ] },
                    { "headers": { "X-Variant": "{vars.v}" } },
                    { "name": "released", "when": { "path": "/new", "after": "2020-01-01T00:00:00Z" }, "respond": { "body": "out" } },
                    { "name": "unreleased", "when": { "path": "/next", "after": 4102444800u64 }, "respond": { "body": "too soon" } },
                    { "name": "big", "when": { "path": "/big" }, "respond": { "body": "0123456789".repeat(400) } },
                    { "name": "relative", "when": { "path": "/relative" }, "rewrite": "/{query.to}" },
                    { "name": "teapot", "when": { "path": "/tea" }, "error": 418 },
                    { "name": "never", "when": { "path": "/never" }, "respond": { "status": 201, "body": "" } },
                ],
                "errors": [
                    { "status": [418], "routes": [{ "name": "again", "error": 500 }] },
                    { "status": [404], "routes": [{ "name": "found", "when": { "path": "/lost*" }, "redirect": { "to": "/", "status": 302 } }] },
                ],
            }] }),
            files: &[],
            requests: vec![
                get("http://misc.example:@http@/abc"),
                with("http://misc.example:@http@/abc", &[("X-No", "1")]),
                get("http://misc.example:@http@/new"),
                get("http://misc.example:@http@/next"),
                get("http://misc.example:@http@/big"),
                with(
                    "http://misc.example:@http@/big",
                    &[("Accept-Encoding", "gzip")],
                ),
                with(
                    "http://misc.example:@http@/big",
                    &[("Accept-Encoding", "gzip;q=0.5, zstd")],
                ),
                get("http://misc.example:@http@/relative?to=never"),
                get("http://misc.example:@http@/relative?to=a%0d%0ab"),
                get("http://misc.example:@http@/tea"),
                get("http://misc.example:@http@/never"),
                get("http://misc.example:@http@/lost/and"),
                get("http://misc.example:@http@/nowhere"),
            ],
        },
    ]
}
