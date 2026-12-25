---
title: Balance load over several origins
summary: Pick a policy, retry on another origin, and take a broken one out.
---

Give `to` a list, and upstreamer spreads requests over it:

```toml
routes = [{ proxy.to = ["http://10.0.0.1:3000", "http://10.0.0.2:3000", "http://10.0.0.3:3000"] }]
```

With more than one origin, two things are on without a setting. A failed `GET` is tried once more on another origin, and an origin that fails three times in a row is left out for 10 seconds.

## Pick a policy

| `balance` | sends the request to | use it when |
|---|---|---|
| `"roundRobin"` | each origin in turn | requests cost about the same. This is the default |
| `"leastRequests"` | the origin with the fewest requests in flight | some requests are much slower than others |
| `"p2c"` | the less busy of two origins picked at random | there are many origins |
| `{ hash = "…" }` | the same origin for the same key | origins keep something in memory, such as a session or a cache |

```toml
[[sites.routes]]
[sites.routes.proxy]
to = ["http://10.0.0.1:3000", "http://10.0.0.2:3000"]
balance = "leastRequests"
```

Requests in flight are counted per worker, because the workers share no memory.

## Give a larger origin more

```toml
[[sites.routes]]
[sites.routes.proxy]
to = ["http://10.0.0.1:3000", { url = "http://10.0.0.2:3000", weight = 3 }]
```

The second origin gets three requests for every request the first one gets. A weight of 0 takes an origin out of rotation and leaves it in the config.

## Keep a session on one origin

```toml
[[sites.routes]]
[sites.routes.proxy]
to = ["http://10.0.0.1:3000", "http://10.0.0.2:3000"]
balance.hash = "{cookie.session}"
```

The same cookie reaches the same origin while that origin is healthy, on every worker and after a restart. When you add or remove an origin, only the sessions that have to move do. Requests without the cookie go round robin.

## Check health

Passive checks watch real traffic. Active checks ask the origin at an interval:

```toml
[[sites.routes]]
[sites.routes.proxy]
to = ["http://10.0.0.1:3000", "http://10.0.0.2:3000"]
health.passive = { maxFails = 3, cooldown = "15s" }
health.active = { path = "/healthz", interval = "5s", timeout = "1s" }
```

An origin that fails three probes in a row is out. It comes back after two good ones. When no origin is left, the client gets a 503 with `Retry-After`.

## Retry more, or not at all

```toml
[[sites.routes]]
[sites.routes.proxy]
to = ["http://10.0.0.1:3000", "http://10.0.0.2:3000"]
retries = 2
failStatuses = [502, 503]
```

`failStatuses` makes those answers count as failures too. upstreamer retries only a request that is safe to send twice. It never repeats a `POST`, and it never repeats a request whose body has started. Set `retries = 0` to turn retries off.
