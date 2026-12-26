---
title: Run it as a service
summary: A systemd unit with its own user, reloads that report failure, and ports that stay open.
---

On Linux the installer offers to set this up. These are the same steps by hand.

1. Put your config at `/etc/upstreamer/config.toml`, and check it:

   ```sh
   upstreamer check --config /etc/upstreamer/config.toml
   ```

2. Save this as `/etc/systemd/system/upstreamer.service`:

   ```ini
   [Unit]
   Description=upstreamer
   After=network.target

   [Service]
   Type=notify-reload
   ExecStart=/usr/local/bin/upstreamer run --config /etc/upstreamer/config.toml --reload-socket %t/upstreamer/reload
   ExecReload=/usr/local/bin/upstreamer reload --reload-socket %t/upstreamer/reload
   Restart=on-failure
   DynamicUser=yes
   RuntimeDirectory=upstreamer
   RuntimeDirectoryMode=0700
   StateDirectory=upstreamer
   CacheDirectory=upstreamer
   CacheDirectoryMode=0700
   AmbientCapabilities=CAP_NET_BIND_SERVICE
   CapabilityBoundingSet=CAP_NET_BIND_SERVICE
   LimitNOFILE=1048576
   FileDescriptorStoreMax=4096

   [Install]
   WantedBy=multi-user.target
   ```

3. Start it now and at every boot:

   ```sh
   sudo systemctl enable --now upstreamer
   ```

The service runs as a user of its own that may open ports 80 and 443 and has no other privilege. That user must be able to read the config and any certificate files you name in it.

## Change the config

```sh
sudo systemctl reload upstreamer
```

The command fails if the new config has a mistake, and upstreamer keeps serving the old one. Open connections are not dropped.

## Read the log

```sh
journalctl -u upstreamer -f
```

## What a restart does

`systemctl restart` stops the process and starts a new one. In between, systemd holds the listening sockets, so new connections wait and none are refused. Connections that were already open are closed.

To change the config or the program, reload instead. A reload [closes nothing](/docs/upgrades).

## Open the firewall

Open TCP ports 80 and 443, and UDP port 443 for HTTP/3.

## Remove it

```sh
sudo systemctl disable --now upstreamer
sudo rm /etc/systemd/system/upstreamer.service
sudo systemctl daemon-reload
```

Stop the service before you delete its unit, as above. Your config stays in `/etc/upstreamer`, certificates and other state in `/var/lib/upstreamer`, and [a cache on disk](/docs/caching#keep-it-on-disk) in `/var/cache/upstreamer`.
