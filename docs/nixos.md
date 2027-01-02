---
title: On NixOS
summary: Virtual hosts as options, checked while the system builds.
---

Add the flake input, and import the module:

```nix
{
  inputs.upstreamer.url = "github:GustavoWidman/upstreamer/stable";

  outputs = { nixpkgs, upstreamer, ... }: {
    nixosConfigurations.server = nixpkgs.lib.nixosSystem {
      modules = [
        upstreamer.nixosModules.default
        ./configuration.nix
      ];
    };
  };
}
```

Then describe your sites:

```nix
{
  services.upstreamer = {
    enable = true;
    virtualHosts."app.example.com" = {
      tls.acme.email = "you@example.com";
      proxy = "http://127.0.0.1:3000";
    };
    virtualHosts."www.example.com" = {
      tls.acme.email = "you@example.com";
      routes = [
        { when.path = "/api/*"; proxy = "http://127.0.0.1:4000"; }
        { files.root = "/srv/www"; }
      ];
    };
  };
}
```

The module writes the config, opens the firewall, and runs `upstreamer check` while the system builds. A bad route fails the build and never reaches the server.

A switch reloads the service, whether the config or the program changed. If upstreamer refuses the new config, the switch fails and the old one serves on.

For commands such as [`purge`](/docs/caching#remove-a-page), the program is `/etc/upstreamer/upstreamer`.

## Certificates from the NixOS ACME module

Without `tls.acme`, each virtual host gets a certificate from `security.acme` over DNS-01, which also covers wildcards:

```nix
{
  security.acme = {
    acceptTerms = true;
    defaults = {
      email = "you@example.com";
      dnsProvider = "cloudflare";
      environmentFile = "/run/secrets/acme.env";
    };
  };
}
```

## The rest of the config

Routes take the same steps as [the config reference](/docs/config). Load balancing, health checks, and rate limits are keys of a step, so they need no options of their own. `services.upstreamer.settings` takes any top-level key.

[Forwards](/docs/forwards) have an option of their own. The firewall stays closed for them until you say otherwise:

```nix
{
  services.upstreamer.forwards.postgres = {
    listen = [ "0.0.0.0:5432" ];
    to = "10.0.0.5:5432";
    openFirewall = true;
  };
}
```

## On Epitaph's kernel

There is a build made for [Epitaph](/docs/epitaph), which answers more requests on the same CPU. On a machine that runs that kernel, the module picks it by itself.
