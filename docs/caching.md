---
title: Cache what your app answers
summary: Ask your app once, answer everyone, and stay up while it is down.
---

Set `cache` on a `proxy` step:

```toml
[[sites.routes]]
proxy.to = "http://127.0.0.1:3000"
proxy.cache = true
```

Your app decides what is kept. upstreamer stores a response that says how long it is good for, as `Cache-Control: max-age=60` does, and answers with it until that time is over. When many clients ask for a page that is not stored yet, one request goes to your app and the others wait for its answer.

A response that does not say how long it is good for is not stored.

## Give a lifetime to an app that says none

```toml
[[sites.routes]]
when.path = ["/assets/*", "/blog/*"]
requestHeaders.Cookie = false

[[sites.routes]]
proxy.to = "http://127.0.0.1:3000"
proxy.cache.ttl = "1m"
```

`ttl` holds for responses that say nothing themselves. A lifetime from your app comes first. It covers the statuses 200, 301, and 302. To choose them yourself, write `ttl = { "200" = "1m", "404" = "10s" }`.

**`ttl` does not cover a request with a cookie,** because the page may be made for that one visitor. Most sites set a cookie sooner or later, and browsers then send it with every request. For the paths that are the same for everyone, take the cookie away before the cached step, as the first step does here.

Leave `ttl` out where your app tells visitors apart by anything else, such as their address.

## Stay up while the app is down

```toml
[[sites.routes]]
proxy.to = "http://127.0.0.1:3000"
[sites.routes.proxy.cache]
ttl = "1m"
staleWhileRevalidate = "10m"
staleIfError = "24h"
```

For the first minute, the page comes from the cache. After that it is stale:

- For 10 minutes, a stale page is still sent at once, while one request asks your app for the next one. Nobody waits.
- For 24 hours, a stale page is sent when your app cannot be reached or answers 500, 502, 503, or 504.

## See that it works

`statusHeader = true` adds a header that says how each response was answered:

```sh
curl -si https://app.example.com/ | grep -i cache-status
```

| you see | it means |
|---|---|
| `fwd=uri-miss; stored; ttl=60` | your app answered, and the answer is kept for 60 seconds |
| `hit; ttl=42` | it came from the cache and is good for 42 more seconds |
| `fwd=uri-miss` | your app answered, and the answer is not kept |

[The access log and the metrics](/docs/observe) have the same.

## What is never stored

- A response with `Set-Cookie`, or with `Cache-Control: private` or `no-store`.
- The answer to a request with `Authorization`, unless your app gives it a lifetime and allows it with `public`, `s-maxage`, or `must-revalidate`.
- The answer to a request with a cookie, unless your app gives it a lifetime or has it checked at every use, with `no-cache` and an `ETag`.
- The answer to anything but a `GET`.
- The answer to a request for a part of a file, unless you set [`slice`](#store-large-files-in-slices).
- An event stream.
- A body larger than a sixteenth of the cache, which is 16 MiB unless you change the cache's size. `maxObject` moves that limit, and `slice` lifts it.

## Name what a page depends on

Two requests get the same copy when they ask for the same host, path, and query. If a page also depends on a request header, your app has to name that header in `Vary`. Otherwise the first visitor chooses what the others see.

If you cannot change the app, name the header yourself:

```toml
[[sites.routes]]
proxy.to = "http://127.0.0.1:3000"
proxy.cache.ttl = "1m"
proxy.cache.by = ["{header.X-Theme}"]
```

`by` takes any [placeholder](/docs/config#templates), such as `{remote_host}` for the client's address.

## Compress a page once

```toml
[[sites.routes]]
encode = ["zstd", "br", "gzip"]

[[sites.routes]]
proxy.to = "http://127.0.0.1:3000"
proxy.cache = true
```

upstreamer keeps the compressed copy beside the page. It compresses a page once for each encoding, and not again for every visitor.

## Remove a page

A successful `POST`, `PUT`, `PATCH`, or `DELETE` to an address removes what is stored for it. After a change that upstreamer does not see, such as a deploy, remove the pages yourself:

```sh
sudo upstreamer purge --all
sudo upstreamer purge https://example.com/blog/post
sudo upstreamer purge 'https://example.com/blog/*'
```

Write the address as a visitor's browser sends it. A `*` at the end takes every address that starts so, and the quotes keep your shell from reading it. Once the command returns, no new request gets what it removed. Copies that browsers have stay there.

The command asks the running service on its reload socket, which [the systemd unit](/docs/service) and [the NixOS module](/docs/nixos) set up. No request over the network can purge. If your socket is elsewhere, add `--reload-socket PATH`.

A page whose path a step [rewrites](/docs/routes) can have a second address. The reference says [which one to give](/docs/config#removing-what-is-stored).

## Choose its size

```toml
cache.size = "512MiB"

[[sites]]
name = "app"
hosts = ["app.example.com"]

[[sites.routes]]
proxy.to = "http://127.0.0.1:3000"
proxy.cache = true
```

All sites share one cache. Without `size`, it takes up to 256 MiB of memory. When it is full, the oldest responses go first, except those that were used since they were stored.

A reload keeps the cache, and so does [an upgrade](/docs/upgrades). A restart starts with an empty one.

## Keep it on disk

```toml
cache.path = "/var/cache/upstreamer"
cache.size = "10GiB"

[[sites]]
name = "app"
hosts = ["app.example.com"]

[[sites.routes]]
proxy.to = "http://127.0.0.1:3000"
proxy.cache = true
```

The cache can now be larger than your memory, and a restart keeps it too. A crash or a power cut empties it.

[The systemd unit](/docs/service) and [the NixOS module](/docs/nixos) make this directory for the service alone. Nobody else may write to it, because they could then choose what your visitors get.

Each stored response still takes about a kilobyte of memory. The default of 64 MiB is enough for some 60,000 of them. `cache.memory` changes it.

While upstreamer is stopped, it does not see what your app changes. If something changed, [empty the cache](#remove-a-page) after the start. The files stay on the disk until their room is needed.

## Store large files in slices

```toml
cache.path = "/var/cache/upstreamer"
cache.size = "100GiB"

[[sites]]
name = "media"
hosts = ["media.example.com"]

[[sites.routes]]
proxy.to = "http://127.0.0.1:9000"
proxy.cache = { ttl = "24h", slice = "4MiB" }
```

Players ask for a video in parts, and upstreamer does not store a part. With `slice`, it fetches and keeps a file in pieces of that size, and only the pieces that somebody asks for. When a player skips to the middle, your origin sends the pieces there, once for all visitors.

The origin has to answer range requests and give the file a strong `ETag`, as web servers and object stores do. Otherwise `slice` changes nothing for that file. A size between 1 MiB and 8 MiB suits most files.

If a file changes while someone downloads it, that download is cut, because pieces of two versions do not make a file. The next request gets the new version.

The reference has [every rule](/docs/config#response-cache).
