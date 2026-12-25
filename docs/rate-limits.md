---
title: Limit how fast clients ask
summary: Give each client, key, or path a rate, and answer 429 above it.
---

A `limit` step lets a client make a number of requests per second, minute, or hour:

```toml
routes = [
  { when.path = "/api/*", limit = { rate = "20/s", burst = 40 } },
  { proxy = "http://127.0.0.1:3000" },
]
```

A client may send 40 requests at once and 20 every second after that. Above it, the client gets a 429 with a `Retry-After` header.

The rate is exact. A client gets the same rate however many connections it opens and however many workers upstreamer has.

## Protect a login

```toml
[[sites.routes]]
name = "login"
when = { path = "/login", method = "POST" }
limit = { rate = "5/m", burst = 5 }

[[sites.routes]]
proxy = "http://127.0.0.1:3000"
```

## Choose who shares a rate

`key` decides. Each distinct value has a rate of its own:

| `key` | who shares a rate |
|---|---|
| `"{remote_net}"` | an IPv4 address, or an IPv6 /64. This is the default |
| `"{header.X-Api-Key}"` | everyone with the same API key |
| `"{cookie.session}"` | one session |
| `"all"` | everyone |

Behind Cloudflare or a load balancer, [set `trustedProxies`](/docs/behind-a-cdn) first. Otherwise all your visitors share the rate of the proxy in front.

## Answer in your own format

```toml
[[sites.routes]]
limit = { rate = "50/s", key = "{header.X-Api-Key}" }

[[sites.routes]]
proxy = "http://127.0.0.1:9000"

[[sites.errors]]
status = [429]
routes = [
  { headers.Content-Type = "application/json" },
  { respond.body = '{{"error":"rate_limited","retry_after":{err.retry_after}}}' },
]
```

`{{` and `}}` are literal braces.

## What it does not do

Each upstreamer counts for itself. Two servers with the same config give a client twice the rate. A restart, and an upgrade, starts every client with a full allowance. A reload does not.
