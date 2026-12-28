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
- If the new program does not start or rejects the config, it is stopped before it has taken any connection. The reload fails, and the old process serves on.

If you wrote the systemd unit yourself, it must say `Type=notify-reload` or `Type=notify`, as [the one in this guide](/docs/service) does. With `Type=simple`, which is also what a unit without a `Type` gets, systemd is not told about the new process, and would stop the service when the old one exits. So the reload fails there, and the old process serves on until you restart the service.

If the version that is running is older than 0.19.1, do not reload such a service after you replaced the program: it would go down. Restart it.

## What starts fresh

Rate limits start with a full allowance, the response cache starts empty unless it is [on disk](/docs/caching#keep-it-on-disk), origins start healthy, and metric counters start at zero. A plain config reload keeps all of these.

An upgrade from a version older than 0.21.0 empties a cache on disk, once.

## Go back

A downgrade is the same operation with an older program. Check your config with the older program first, because it may not know a key you use:

```sh
./upstreamer-x86_64-linux check --config /etc/upstreamer/config.toml
```

## On a Mac

A reload rereads the config only. To change the program, restart it.
