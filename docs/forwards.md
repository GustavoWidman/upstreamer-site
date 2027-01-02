---
title: Forward TCP and UDP
summary: Put a database, SSH, DNS, or a VPN behind the same proxy.
---

A site speaks HTTP. For everything else there are forwards, which pass bytes on without reading them:

```toml
version = 1

[[forwards]]
name = "postgres"
listen = ["0.0.0.0:5432", "[::]:5432"]
to = "10.0.0.5:5432"
```

Forwards and sites fit in one config, and you can leave out either.

A forward has no login, and what is behind it may have none. Open its port only to those who need it.

## Several origins

```toml
[[forwards]]
name = "postgres"
listen = ["0.0.0.0:5432"]
to = ["10.0.0.5:5432", "10.0.0.6:5432"]
balance = "leastConnections"
health.active = { interval = "5s" }
```

`balance` is `"roundRobin"`, `"leastConnections"`, or `{ hash = "{remote_host}" }`, which keeps a client on one origin. When an origin refuses a connection, the next one gets it. An active check passes when the origin accepts a connection.

## Close what nobody uses

An open connection stays open for as long as both sides want. To close one that has carried nothing for an hour:

```toml
[[forwards]]
name = "ssh"
listen = ["0.0.0.0:2222"]
to = "10.0.0.7:22"
timeouts.idle = "1h"
```

## Tell the origin who the client is

The origin sees connections from upstreamer. If it can read the PROXY protocol, upstreamer sends the client's address ahead of the first byte:

```toml
[[forwards]]
name = "mail"
listen = ["0.0.0.0:25"]
to = "10.0.0.8:25"
proxyProtocol = "v2"
```

Turn it on at the origin too. One that does not expect the header takes it for a broken client.

## UDP

```toml
[[forwards]]
name = "dns"
protocol = "udp"
listen = ["0.0.0.0:53", "[::]:53"]
to = ["10.0.0.8:53", "10.0.0.9:53"]
timeouts.idle = "5s"
```

UDP has no connections, so a client is known by its address and port. Its first datagram picks an origin, and the client stays with it until neither side has sent anything for `timeouts.idle`, 60 seconds by default. A DNS client asks from a new port each time, so a short time suits it. A VPN does well with the default.

`maxSessions` is how many clients a UDP forward has at once, 10,000 by default. Datagrams of any more are dropped, and the log says so.

## Reloads and upgrades

A reload leaves open connections alone. [An upgrade](/docs/upgrades) moves TCP connections to the new program, and they stay open.

[Metrics](/docs/observe) count the connections and the bytes of each forward. The reference has [every key](/docs/config#forwards).
