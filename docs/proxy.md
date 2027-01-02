---
title: Proxy to an app
summary: Forward requests, pass on the client's address, and set headers and timeouts.
---

The shortest form names one origin:

```toml
routes = [{ proxy = "http://127.0.0.1:3000" }]
```

Write `https://` to speak TLS to the origin. WebSockets, streamed bodies, and server-sent events pass through with no setting. An app that speaks [gRPC](/docs/grpc) needs one more word.

## Send part of a site to another app

```toml
routes = [
  { when.path = "/api/*", proxy = "http://127.0.0.1:4000" },
  { proxy = "http://127.0.0.1:3000" },
]
```

If the API does not expect the `/api` prefix, remove it first:

```toml
[[sites.routes]]
when.path = "/api/*"
routes = [{ stripPrefix = "/api" }, { proxy = "http://127.0.0.1:4000" }]

[[sites.routes]]
proxy = "http://127.0.0.1:3000"
```

## What the app receives

upstreamer passes the client's `Host` on and sets these headers:

| header | value |
|---|---|
| `X-Real-IP` | the client's address |
| `X-Forwarded-For` | the client's address |
| `X-Forwarded-Proto` | `http` or `https` |
| `X-Forwarded-Host` | the host the client asked for |

A client cannot forge its address. upstreamer replaces or removes every header that apps commonly read an address from, such as `CF-Connecting-IP` and `Forwarded`.

If a CDN or a load balancer is in front of upstreamer, [tell upstreamer about it](/docs/behind-a-cdn). Until then, the client's address is the address of the CDN.

## Change headers

`headers` inside `proxy` edits the request that goes to the origin. `headers` beside `proxy` is a step of its own and edits the response. A string sets a header, and `false` removes it:

```toml
routes = [
  { headers = { Server = false, X-Frame-Options = "DENY" } },
  { proxy = { to = "http://127.0.0.1:3000", headers = { Host = "internal.example.com", Cookie = false } } },
]
```

Values are templates, so `"{remote_host}"` becomes the client's address. The reference lists [every placeholder](/docs/config#templates).

## Set timeouts

```toml
[[sites.routes]]
[sites.routes.proxy]
to = "http://127.0.0.1:3000"
timeouts = { dial = "2s", responseHeader = "30s" }
```

By default, upstreamer waits 5 seconds for a connection to the origin and sets no limit on how long the origin may think. When the origin refuses the connection, the client gets a 502. When a timeout runs out, the client gets a 504. [Error pages](/docs/errors) shows how to answer those yourself.

## Ask the app less often

`proxy.cache = true` keeps the responses that your app allows to be kept, and answers later requests with them. [Cache what your app answers](/docs/caching) has the rest.

## Add a second origin

`to` takes a list. [Balance load](/docs/load-balancing) continues from there.
