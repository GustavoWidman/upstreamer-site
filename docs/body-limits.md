---
title: Limit how much clients send
summary: Give request bodies a largest size, and answer 413 above it.
---

A `maxBody` step sets the largest request body that the `proxy` steps after it send on:

```toml
routes = [
  { maxBody = "10MiB" },
  { proxy = "http://127.0.0.1:3000" },
]
```

A larger one is answered with a 413. Without a limit, upstreamer sends on a body of any size, so your app has to refuse what it does not want.

## Every site at once

```toml
limits.maxBody = "1MiB"
```

This goes at the top of the config, beside `version`. A `maxBody` step replaces it for the requests it runs for.

## More for one path

The last `maxBody` that ran before `proxy` is the one that counts, so put the general one first:

```toml
[[sites.routes]]
maxBody = "10MiB"

[[sites.routes]]
when.path = "/upload/*"
maxBody = "2GiB"

[[sites.routes]]
when.path = "/registry/*"
maxBody = false

[[sites.routes]]
proxy = "http://127.0.0.1:3000"
```

`false` takes the limit away. `0` allows only requests without a body.

| you write | it is |
|---|---|
| `"64KiB"`, `"10MiB"`, `"2GiB"` | multiples of 1024 |
| `"64KB"`, `"10MB"`, `"2GB"` | multiples of 1000 |
| `1048576` | bytes |

## Answer in your own words

```toml
[[sites.errors]]
status = [413]
routes = [{ respond.body = "That file is too large.\n" }]
```

## What your app sees

Most requests say how long their body is. One that says it is too long is refused before upstreamer talks to your app.

A body that does not say its length is counted as it passes through. At the first byte too many the client gets the 413 and the connection to your app closes. Your app sees a body that was cut short, so do not take a body for complete until it has ended.

A body that is too large is not a failure of your app. It is not sent again, and it does not count against the app's [health](/docs/load-balancing).

## What it does not limit

Steps that answer without reading the body, such as `files`, `respond`, and `redirect`, ignore the limit. So does a WebSocket once it is open. The size of the headers has [a limit of its own](/docs/config#top-level).
