---
title: Serve static files
summary: Serve a directory, a single-page app, and files you compressed ahead of time.
---

```toml
routes = [{ files.root = "/srv/www" }]
```

A request for `/about/` gets `/srv/www/about/index.html`. Content types, ranges, and conditional requests are handled. A path cannot leave the root.

## Serve a single-page app

Send every path that is not a file to `index.html`:

```toml
routes = [
  { tryFiles = { root = "/srv/app", paths = ["{path}", "/index.html"] } },
  { files.root = "/srv/app" },
]
```

If the app has an API, put its step first:

```toml
routes = [
  { when.path = "/api/*", proxy = "http://127.0.0.1:4000" },
  { tryFiles = { root = "/srv/app", paths = ["{path}", "/index.html"] } },
  { files.root = "/srv/app" },
]
```

## Compress ahead of time

If your build writes `app.js.br` and `app.js.gz` beside `app.js`, name the encodings in the order you prefer:

```toml
routes = [{ files = { root = "/srv/www", precompressed = ["br", "zstd", "gzip"] } }]
```

To compress responses as they are sent, add an `encode` step:

```toml
routes = [
  { encode = ["zstd", "gzip"] },
  { files.root = "/srv/www" },
]
```

gzip runs at level 1, as it does in nginx. A higher level makes smaller responses and costs more CPU, up to 9:

```toml
routes = [
  { encode = ["zstd", { gzip = 6 }] },
  { files.root = "/srv/www" },
]
```

## Set how long browsers keep a file

```toml
routes = [
  { when.path = "/assets/*", headers.Cache-Control = "public, max-age=31536000, immutable" },
  { when.path = ["/", "*.html"], headers.Cache-Control = "no-cache" },
  { files.root = "/srv/www" },
]
```

## Show your own 404 page

```toml
[[sites.routes]]
files.root = "/srv/www"

[[sites.errors]]
status = [404]
routes = [{ rewrite = "/404.html" }, { files.root = "/srv/www" }]
```

The page is sent with status 404. [Error pages](/docs/errors) covers the rest.
