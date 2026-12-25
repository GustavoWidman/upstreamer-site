---
title: Error pages
summary: Answer a 404, a 502, or a 429 with a page or a body of your own.
---

Error routes run when a request ends in an error: a missing file, an origin that cannot be reached, a rate limit, or an `error` step. They are ordinary steps under `errors`:

```toml
[[sites.routes]]
proxy = "http://127.0.0.1:3000"

[[sites.errors]]
status = [502, 503, 504]
routes = [
  { headers.Cache-Control = "no-store" },
  { respond.body = "We are updating the shop. Try again in a minute.\n" },
]
```

upstreamer uses the first entry whose `status` lists the error. An entry without `status` takes every error. The response keeps the status of the error.

An error that the app itself answers, such as its own 404 page, passes through untouched.

## Serve a page from disk

```toml
[[sites.routes]]
files.root = "/srv/www"

[[sites.errors]]
routes = [
  { rewrite = "/errors/{err.status_code}.html" },
  { files.root = "/srv/www" },
]
```

## Close part of a site

```toml
routes = [
  { when.path = "/internal/*", error = 404 },
  { proxy = "http://127.0.0.1:3000" },
]
```
