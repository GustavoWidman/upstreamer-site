---
title: Sites, steps, and matchers
summary: How upstreamer decides who answers a request.
---

A config is a list of sites. A site has the names it answers and a list of steps. This page explains what happens to a request between the two.

## Finding the site

upstreamer compares the request's host with the `hosts` of the sites on that address. An exact name wins over a wildcard such as `*.example.com`, and a wildcard wins over `*`.

Two sites may not claim the same name on the same address. `upstreamer check` names both when they do.

## Running the steps

A step has an optional matcher, `when`, and exactly one action. upstreamer goes through the list from the top. It skips a step whose `when` does not hold.

There are two kinds of actions:

- **Some change the request or the response, and the next step runs.** They are `set`, `rewrite`, `stripPrefix`, `tryFiles`, `headers`, `requestHeaders`, `encode`, and `limit`.
- **Some answer, and the list ends there.** They are `proxy`, `files`, `respond`, `redirect`, `error`, and `metrics`.

A request that reaches the end of the list gets a 404.

```toml
version = 1

[[sites]]
name = "shop"
hosts = ["shop.example.com"]
tls.acme.email = "you@example.com"
routes = [
  { headers = { X-Frame-Options = "DENY" } },
  { when.path = "/old/*", redirect = { to = "https://shop.example.com/", status = 301 } },
  { when.path = "/api/*", proxy = "http://127.0.0.1:4000" },
  { files.root = "/srv/shop" },
]
```

The first step has no `when`, so it runs for every request. It sets a header and moves on. The other three answer, each for its own part of the site.

`upstreamer check` warns about a step that can never run because one above it always answers.

## Matching more than a path

Everything inside one `when` must hold:

```toml
routes = [
  { when = { path = "/admin/*", method = "POST", header.X-Admin = "yes" }, proxy = "http://127.0.0.1:4000" },
  { error = 404 },
]
```

Use `any`, `all`, and `none` to combine matchers:

```toml
routes = [
  { when.none = [{ path = "/healthz" }, { header.Authorization = "Bearer *" }], error = 401 },
  { proxy = "http://127.0.0.1:4000" },
]
```

[The reference](/docs/config#steps-and-matchers) lists every test, including regular expressions, query arguments, files that exist, and points in time.

## Grouping steps

`routes` inside a step runs a list for the requests that match, so you write the matcher once:

```toml
[[sites.routes]]
when.path = "/api/*"
routes = [
  { stripPrefix = "/api" },
  { requestHeaders = { X-Api = "1" } },
  { proxy = "http://127.0.0.1:4000" },
]

[[sites.routes]]
files.root = "/srv/www"
```

`firstOf` runs only the first step of its list whose `when` holds.

## Why it costs nothing to leave things out

upstreamer compiles the config into a plan when it starts and when it reloads. Names become numbers, templates are parsed, and a feature that no step uses is absent from the plan. A config without a `limit` step does no rate limiting work, and one without a `metrics` step counts nothing.

## See it

[The playground](/playground) runs the same compiler and the same router in your browser. Paste a config, send it a request, and watch which steps the request passes.
