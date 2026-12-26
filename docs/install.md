---
title: Install, update, and remove
summary: One command for all three, and the same steps by hand.
---

```sh
curl -fsSL https://upstreamer.r3dlust.com | sh
```

On a machine without upstreamer, this installs the newest release. On a machine that has it, it opens a menu: update, move to another version, or uninstall.

Without a terminal, as in CI or a cron job, there is no menu and no question: it installs the newest release, or updates the one that is there.

You need Linux on x86_64 or aarch64, or a Mac with Apple silicon and macOS 14 or later. The Linux program is linked statically, so any distribution works.

## Read the script first

```sh
curl -fsSL https://upstreamer.r3dlust.com/install.sh | less
```

It downloads the program from [the releases on GitHub](https://github.com/GustavoWidman/upstreamer/releases) and checks it against the `SHA256SUMS` published with it before it installs anything. That proves the program arrived whole and is the file that release lists, not who made the release: the list comes from the same place as the program.

## Without questions

Options go after `sh -s --`. With `--yes` it asks nothing in a terminal either. Only `sudo` may still ask for your password:

```sh
curl -fsSL https://upstreamer.r3dlust.com | sh -s -- --version 0.16.0 --yes
curl -fsSL https://upstreamer.r3dlust.com | sh -s -- uninstall --yes
curl -fsSL https://upstreamer.r3dlust.com | sh -s -- --help
```

## By hand

```sh
# on a Mac: file=upstreamer-aarch64-darwin
file=upstreamer-$(uname -m)-linux
curl -fL --remote-name-all "https://github.com/GustavoWidman/upstreamer/releases/latest/download/{$file,SHA256SUMS}"

# on a Mac: shasum -a 256 -c, and sudo mkdir -p /usr/local/bin before it
grep "$file" SHA256SUMS | sha256sum -c && sudo install -m 755 "$file" /usr/local/bin/upstreamer
```

To remove it, delete `/usr/local/bin/upstreamer`. If it runs as a service, [remove that first](/docs/service#remove-it).

## With Nix

On NixOS, use [the module](/docs/nixos). Anywhere else with flakes:

```sh
nix run github:GustavoWidman/upstreamer/stable -- example
```

The `stable` branch follows releases, and their builds are in the cache `https://cache.r3dlust.com`.

## Next

[Write your first site](/docs/first-site), or [run upstreamer as a service](/docs/service).
