---
title: On Epitaph
summary: The same proxy on a kernel written in Rust, and what it gains there.
---

[Epitaph](https://github.com/GustavoWidman/epitaph-os) is a kernel written in Rust that runs Linux programs as they are. upstreamer's Linux build is one of those programs, so it runs there with the same config.

There is also a build made for Epitaph, which uses calls that Linux does not have. This page came to you through it.

## What it gains

Requests per second through each proxy, with one worker on one CPU:

| 1 KiB responses | Linux | Epitaph | Epitaph's own calls |
|---|--:|--:|--:|
| upstreamer | 282,000 | 479,000 | 698,000 |
| nginx | 220,000 | 356,000 | |
| HAProxy | 203,000 | 319,000 | |

| 1 MiB responses | Linux | Epitaph | Epitaph's own calls |
|---|--:|--:|--:|
| upstreamer | 8,230 | 18,500 | ≥ 34,100 |
| HAProxy | 5,940 | 10,300 | |
| nginx | 3,000 | 7,100 | |

Each proxy is the same Linux program on both kernels. upstreamer's build for Epitaph makes the kernel's own calls instead. At 1 KiB, it answers 1.5 times the requests of the Linux build on the same kernel, and 2.5 times those of the Linux build on Linux. At 1 MiB, the app behind it ran out of CPU first.

Each kernel ran in a virtual machine with four CPUs on the same Apple M6: Linux 7.3.9 and Epitaph 0.252. The proxy had one CPU and the app another. On the other two, 64 clients kept their connections open, over HTTP/1.1 without TLS. Each number is the median of five rounds.

- Everything stayed inside one machine, so the numbers say nothing about a network card.
- Linux ran with its default guards against leaks of the CPU. Epitaph has fewer of them, which saves it some time in every call.
- The proxies are upstreamer 0.11.0, nginx 1.30.9, and HAProxy 3.5.0, the same programs on both kernels. The build for Epitaph is upstreamer 0.12.0, compiled for an Apple CPU. The package is for any Arm CPU, and may be slower.

[Epitaph's documentation](https://github.com/GustavoWidman/epitaph-os/blob/main/docs/performance.md#reverse-proxies) says how to repeat them, and where Epitaph is slower than Linux.

## Where the speed comes from

A proxy mostly waits, reads, and writes. On Linux, it asks which connections have something for it, then makes one call to read each of them and another to write each answer.

The build for Epitaph gives its connections to a queue of the kernel. One call sends what it has for all of them, and returns what arrived for any of them. Where nothing has to be encrypted, a response body goes to the client from the memory it arrived in, without a copy.

The log says which of the two you have:

```sh
journalctl -u upstreamer | grep queues
```

On Linux, the build for Epitaph finds no queues, says so, and works as the Linux build does. The Linux build is the faster one there.

## On NixOS

Epitaph's module replaces the kernel of your NixOS and leaves the rest. upstreamer's module sees that and takes the build for Epitaph, so your sites stay as they are:

```nix
{
  inputs.upstreamer.url = "github:GustavoWidman/upstreamer/stable";
  inputs.epitaph.url = "github:GustavoWidman/epitaph-os/stable";

  outputs = { nixpkgs, upstreamer, epitaph, ... }: {
    nixosConfigurations.server = nixpkgs.lib.nixosSystem {
      modules = [
        upstreamer.nixosModules.default
        epitaph.nixosModules.default
        ./configuration.nix
      ];
    };
  };
}
```

Run `nixos-rebuild boot`, then restart. A machine on Linux cannot switch to Epitaph while it runs. The generations from before stay in the boot menu with their Linux, and the machine returns to the last of them by itself when Epitaph does not come up.

Epitaph is young. It has booted on one kind of real machine so far, an Arm server in a cloud. Read [what it needs](https://github.com/GustavoWidman/epitaph-os/blob/main/docs/installed.md#requirements) first, and have another way to reset the machine.

With `kubernetes.enable`, upstreamer's module takes the build for Kubernetes, which is a Linux program.

To look around Epitaph without a machine for it, `nix run github:GustavoWidman/epitaph-os` starts one in QEMU, on Linux or a Mac.
