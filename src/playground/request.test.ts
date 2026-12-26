import { beforeAll, describe, expect, test } from "bun:test";

import * as engine from "../../engine/pkg/engine";
import { highlight } from "./highlight";
import { running, type Running } from "./model";
import { candidates, fromRegex, fromVisitor, parseRequest } from "./request";

beforeAll(async () => {
  const module = Bun.file(new URL("../../engine/pkg/engine_bg.wasm", import.meta.url));
  await engine.default({ module_or_path: await module.arrayBuffer() });
});

const BASE = "https://a.example";
const parse = (text: string) => parseRequest(text, BASE, "203.0.113.7");

function run(text: string): Running {
  const report = engine.inspect(text, "toml");
  if (!report.ok) throw new Error(report.diagnostics[0]!.text);
  return running(report, text);
}

describe("the text of a request", () => {
  test("has a method, an address, a protocol and headers", () => {
    expect(parse("POST http://b.example/x?y=1 HTTP/2\nCookie: a=b\nX-A:c\n\nbody")).toEqual({
      method: "POST",
      url: "http://b.example/x?y=1",
      protocol: "h2",
      client: "203.0.113.7",
      headers: [
        ["Cookie", "a=b"],
        ["X-A", "c"],
      ],
    });
  });

  test("may leave out all but the path", () => {
    expect(parse("/x").url).toBe("https://a.example/x");
    expect(parse("").url).toBe("https://a.example/");
    expect(parse("b.example/x").url).toBe("https://b.example/x");
    expect(parse("GET").url).toBe("https://a.example/");
    expect(parse("DELETE /x")).toMatchObject({ method: "DELETE", url: "https://a.example/x" });
  });
});

test("a regex gives a text it matches", () => {
  for (const source of [
    "^/(.+)/$",
    "^/v[0-9]+/users/(\\d+)$",
    "^/(?:docs|blog)/[a-z-]+\\.html$",
    "\\.(css|js)$",
    "^/a{3}b?$",
    "(?i)^/Admin",
  ]) {
    const text = fromRegex(source);
    expect(text, source).toBeDefined();
    expect(text!).toMatch(new RegExp(source.replace("(?i)", ""), "i"));
  }
  expect(fromRegex("^(?=x)y$")).toBeUndefined();
});

describe("suggestions", () => {
  const TEXT = `version = 1
[[sites]]
name = "a"
hosts = ["*.example.com"]
tls = { cert = "/c.pem", key = "/k.pem" }
routes = [
  { when = { path = "/login", method = "POST" }, limit = { rate = "5/m" } },
  { when.path = "/api/*", routes = [
    { when.header.X-Beta = "yes", respond.body = "beta" },
    { proxy = { to = ["http://10.0.0.1:1", "http://10.0.0.2:1"], balance.hash = "{cookie.sid}" } },
  ] },
  { files.root = "/srv" },
]`;

  test("come from what the steps look for", () => {
    const { sites, map } = run(TEXT);
    const made = candidates(sites[0]!, map);
    expect(made.map((one) => one.text)).toEqual([
      "POST https://a.example.com/login",
      "GET https://a.example.com/api/1",
      "GET https://a.example.com/api/1\nX-Beta: yes",
      "GET https://a.example.com/api/1\nCookie: sid=a1",
      "GET https://a.example.com/",
      "GET https://a.example.com/",
      "GET http://a.example.com/",
    ]);
    for (const { text, request } of made) expect(parse(text)).toMatchObject(request);
  });

  test("send one byte too many where a body has a limit", () => {
    const { sites, map } = run(`version = 1
limits.maxBody = "1KiB"
[[sites]]
name = "a"
hosts = ["a.example"]
routes = [
  { when.path = "/upload/*", maxBody = "2KB" },
  { when = { path = "/avatar", method = "PUT" }, maxBody = 0 },
  { when.path = "/registry/*", maxBody = false },
  { when.header.X-Big = "yes", maxBody = 10 },
  { when.path = "/api/*", proxy = "http://10.0.0.1:1" },
]`);
    const large = candidates(sites[0]!, map).filter((one) => one.gets === 413);
    expect(large.map((one) => one.text)).toEqual([
      "POST http://a.example/api/1\nContent-Length: 1025",
      "POST http://a.example/upload/1\nContent-Length: 2001",
      "PUT http://a.example/avatar\nContent-Length: 1",
      "POST http://a.example/api/1\nX-Big: yes\nContent-Length: 11",
    ]);
    expect(large[1]!.label).toBe("POST /upload/1, too large");
    for (const { text, request } of large) expect(parse(text)).toMatchObject(request);
  });

  test("add a cookie where a cache does not cover one", () => {
    const { sites, map } = run(`version = 1
[[sites]]
name = "a"
hosts = ["a.example"]
routes = [
  { when.path = "/x/*", proxy = { to = "http://10.0.0.1:1", cache = { ttl = "5s" } } },
  { proxy = "http://10.0.0.1:1" },
]`);
    const quiet = candidates(sites[0]!, map).filter((one) => one.quiet);
    expect(quiet.map(({ label }) => label)).toEqual(["/x/1 + Cookie"]);
  });

  test("each visitor has an address and a cookie of their own", () => {
    const { sites, map } = run(TEXT);
    const one = candidates(sites[0]!, map)[3]!;
    const [first, second] = [0, 1].map((n) => fromVisitor(one, sites[0]!, map, n));
    expect(first!.headers).toEqual([["cookie", "sid=v1"]]);
    expect(second!.headers).toEqual([["cookie", "sid=v2"]]);
    expect(first!.client).not.toBe(second!.client);
  });

  test("visitors ask for paths of their own where a hash goes by the path", () => {
    const balance = 'balance = { hash = "{path}" }';
    const { sites, map } = run(`version = 1
[[sites]]
name = "a"
hosts = ["a.example"]
routes = [{ proxy = { to = ["http://10.0.0.1:1", "http://10.0.0.2:1"], ${balance} } }]`);
    const [one] = candidates(sites[0]!, map);
    const urls = [0, 1, 2].map((n) => new URL(fromVisitor(one!, sites[0]!, map, n).url).pathname);
    expect(urls).toEqual(["/", "/2", "/3"]);
  });

  test("behind a trusted proxy, the address is in its header", () => {
    const { sites, map } = run(
      `trustedProxies = { from = ["10.0.0.0/8"], header = "X-Real-IP" }\n${TEXT}`,
    );
    const request = fromVisitor(candidates(sites[0]!, map)[0]!, sites[0]!, map, 0);
    expect(request.client).toBe("10.0.0.1");
    expect(new Map(request.headers).get("x-real-ip")).toBe("203.0.113.7");
  });
});

describe("colours", () => {
  const TEXT = `version = 1 # one
[[sites]]
name = "a # b"
tls.acme.email = 'x'
routes = [
  [1],
  { when.path = "/a", respond.body = """
[not] = a table
""" },
]
[sites.x]`;

  test("change nothing in the text", () => {
    for (const language of ["toml", "json", "http"] as const) {
      const lines = highlight(TEXT, language).map((line) => line.map((t) => t.text).join(""));
      expect(lines.join("\n")).toBe(TEXT);
    }
  });

  test("tell tables, keys and comments apart", () => {
    const lines = highlight(TEXT, "toml");
    const toned = (tone: string) =>
      lines.flatMap((line) => line.filter((t) => t.tone === tone).map((t) => t.text));
    expect(toned("head")).toEqual(["[[sites]]", "[sites.x]"]);
    expect(toned("note")).toEqual(["# one"]);
    expect(toned("key")).toEqual([
      "version",
      "name",
      "tls",
      "acme",
      "email",
      "routes",
      "when",
      "path",
      "respond",
      "body",
    ]);
  });
});
