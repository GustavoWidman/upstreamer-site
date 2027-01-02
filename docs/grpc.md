---
title: Serve gRPC
summary: Speak HTTP/2 to an app, and pass its calls, streams, and trailers on.
---

upstreamer speaks HTTP/1.1 to your app unless you say otherwise. A gRPC service needs HTTP/2, so set `http2`:

```toml
version = 1

[[sites]]
name = "grpc"
hosts = ["grpc.example.com"]
tls.acme.email = "you@example.com"

[[sites.routes]]
when.path = "/shop.v1.Orders/*"
proxy = { to = "http://127.0.0.1:50051", http2 = true }
```

Unary calls and streams of every kind work. When either side cancels a call, upstreamer cancels it on the other.

gRPC clients need HTTP/2 too, which upstreamer serves over TLS only. The site therefore needs `tls`.

## TLS to the app

| `to` | upstreamer speaks |
|---|---|
| `http://…` | HTTP/2 without TLS, which most gRPC servers call plaintext or h2c |
| `https://…` | HTTP/2 over TLS. The app has to choose `h2` in the handshake |

An app that does not speak HTTP/2 gets its visitors a 502, and the log says why.

## Balance calls over several apps

gRPC clients send all their calls over one connection. upstreamer balances each call by itself, so one busy client still reaches every app:

```toml
[[sites.routes]]
[sites.routes.proxy]
to = ["http://10.0.0.1:50051", "http://10.0.0.2:50051"]
http2 = true
balance = "leastRequests"
```

A call that an app never looked at goes to the next one, because it did no harm to send it again. That covers an app that is down or about to restart.

## Check health

Active checks send a `GET`, which many gRPC servers answer with 415. Say that this is what you expect:

```toml
[[sites.routes]]
[sites.routes.proxy]
to = ["http://10.0.0.1:50051", "http://10.0.0.2:50051"]
http2 = true
health.active = { path = "/", expect = [415] }
```

## For apps without gRPC

`http2` works for any app that speaks HTTP/2. A WebSocket needs HTTP/1.1, and so does [a cached step](/docs/caching). Give those a step without `http2`.

The reference has [the other rules](/docs/config#http2-origins-and-grpc), such as which trailers pass.
