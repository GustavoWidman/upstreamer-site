---
title: Upgrade without downtime
summary: Replace the program, reload, and no connection is refused.
---

On Linux, run the installer again and choose the update. It replaces the program and reloads the service.

By hand, install the new program over the old one, then reload:

```sh
sudo install -m 755 upstreamer-x86_64-linux /usr/local/bin/upstreamer
sudo systemctl reload upstreamer
```

## What happens

The running process sees that its program file has changed. It starts the new program and hands it the listening sockets. The new process takes over, and the old one finishes the requests it has and exits.

- No connection is refused, and no request fails.
- WebSockets to an `http://` origin move to the new process and stay open. Those to an `https://` origin are closed after the shutdown timeout, 10 seconds by default.
- Forwarded TCP connections move too. A [UDP forward](/docs/forwards#udp) loses no datagram, but its origin hears from each client on another port.
- If the new program does not start or rejects the config, it is stopped before it has taken any connection. The reload fails, and the old process serves on.

If you wrote the systemd unit yourself, it must say `Type=notify-reload` or `Type=notify`, as [the one in this guide](/docs/service) does. With `Type=simple`, which is also what a unit without a `Type` gets, systemd is not told about the new process, and would stop the service when the old one exits. So the reload fails there, and the old process serves on until you restart the service.

If the version that is running is older than 0.19.1, do not reload such a service after you replaced the program: it would go down. Restart it.

## What starts fresh

Rate limits start with a full allowance, origins start healthy, and metric counters start at zero. A plain config reload keeps all of these.

The [response cache](/docs/caching) goes along. One in memory is sent to the new process in the background, which takes a second or two for a gigabyte. Until a page has arrived, a request for it goes to your app.

An upgrade from an older version can empty the cache once: from before 0.23.0 if it is in memory, and from before 0.21.0 if it is on disk.

## Go back

A downgrade is the same operation with an older program. Check your config with the older program first, because it may not know a key you use:

```sh
./upstreamer-x86_64-linux check --config /etc/upstreamer/config.toml
```

## On a Mac

A reload rereads the config only. To change the program, restart it.
