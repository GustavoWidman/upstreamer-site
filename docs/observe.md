---
title: Metrics and access logs
summary: Give Prometheus an endpoint, and write one JSON line per request.
---

## Metrics

A `metrics` step answers in the format Prometheus reads. Put it on an address that only your own machine can reach:

```toml
[[sites]]
name = "metrics"
hosts = ["*"]
listen = ["127.0.0.1:9100"]
routes = [{ when.path = "/metrics", metrics = {} }]
```

You get requests and durations per site and route, responses and failures per origin, origin health, TLS handshakes, open connections, rate limit rejections, what an auth server decided, what the [response cache](/docs/caching) answered, and the connections and bytes of each [forward](/docs/forwards). The reference lists [every metric](/docs/config#metrics).

Requests are counted under the nearest step with a `name`, so name the steps you want to tell apart:

```toml
routes = [
  { name = "api", when.path = "/api/*", proxy = "http://127.0.0.1:4000" },
  { name = "web", proxy = "http://127.0.0.1:3000" },
]
```

upstreamer collects nothing while no site has a `metrics` step.

## Access log

```toml
accessLog = "/var/log/upstreamer/app.log"
routes = [{ proxy = "http://127.0.0.1:3000" }]
```

Each request is one line of JSON with the time, the client's address, the host, the method, the target, the status, the bytes sent, the duration, and the origin that answered. On a cached step, `cache` says how it was answered: `hit`, `stale`, `revalidated`, `miss`, or `bypass`. Behind [a login](/docs/forward-auth) or [a password](/docs/basic-auth), `user` says who it was, and `auth` whether the request `passed`, was `denied`, or the check `failed`.

With [the systemd unit](/docs/service), add `LogsDirectory=upstreamer` so that the service may write there.

To rotate the log, move the file and reload upstreamer. A full disk loses log lines and never slows a request.
