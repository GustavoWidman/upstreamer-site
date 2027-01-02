---
title: Coming from Caddy
summary: The Caddyfile you have, as an upstreamer config.
---

Certificates work the way you are used to. Name the site's hosts and an email address, and upstreamer gets and renews the certificate.

The order works differently. Caddy sorts directives by its own list. upstreamer runs steps in the order you write them.

## A Caddyfile

```txt
app.example.com {
    encode zstd gzip
    handle_path /api/* {
        reverse_proxy 127.0.0.1:4000
    }
    handle {
        root * /srv/app
        try_files {path} /index.html
        file_server
    }
}
```

becomes

```toml
version = 1

[[sites]]
name = "app"
hosts = ["app.example.com"]
tls.acme.email = "you@example.com"
routes = [
  { encode = ["zstd", "gzip"] },
  { when.path = "/api/*", routes = [
    { stripPrefix = "/api" },
    { proxy = "http://127.0.0.1:4000" },
  ] },
  { tryFiles = { root = "/srv/app", paths = ["{path}", "/index.html"] } },
  { files.root = "/srv/app" },
]
```

## Directive by directive

| Caddyfile | upstreamer |
|---|---|
| `reverse_proxy a b` | `proxy.to = ["http://a", "http://b"]` |
| `reverse_proxy h2c://a` | [`proxy = { to = "http://a", http2 = true }`](/docs/grpc) |
| `layer4`, from the caddy-l4 plugin | [`[[forwards]]`](/docs/forwards) |
| `lb_policy least_conn` | `proxy.balance = "leastRequests"` |
| `lb_policy cookie` | `proxy.balance.hash = "{cookie.name}"`, on a cookie your app sets |
| `health_uri /healthz` | `proxy.health.active = { path = "/healthz" }` |
| `fail_duration`, `max_fails` | `proxy.health.passive = { cooldown, maxFails }` |
| `cache`, from the cache-handler plugin | [`proxy.cache = true`](/docs/caching) |
| `forward_auth` | [`forwardAuth`](/docs/forward-auth) |
| `basic_auth` | [`basicAuth`](/docs/basic-auth), with the same hashes |
| `header Name value` | `headers.Name = "value"` |
| `header -Server` | `headers.Server = false` |
| `header_up Host …` | `proxy.headers.Host = "…"` |
| `handle` blocks | `firstOf`, or steps in order |
| `handle_path /api/*` | `stripPrefix` inside `routes` |
| `redir https://… permanent` | `redirect = { to = "https://…", status = 301 }` |
| `respond "ok" 200` | `respond = { body = "ok" }` |
| `request_body { max_size 10MB }` | [`maxBody = "10MB"`](/docs/body-limits) |
| `handle_errors` | [`errors`](/docs/errors) |
| `trusted_proxies` | [`trustedProxies`](/docs/behind-a-cdn) |
| `caddy validate` | `upstreamer check` |
| `caddy reload` | `upstreamer reload` |

## What has no counterpart

There are no plugins, no admin API, no on-demand TLS, no internal certificate authority, no DNS-01 challenge, and no `php_fastcgi`. Rate limits and a response cache are built in.
