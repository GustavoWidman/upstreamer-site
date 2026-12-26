{
  description = "upstreamer-site: the landing page, docs, config playground and installer of upstreamer";

  inputs = {
    nixpkgs.url = "github:nixos/nixpkgs/nixos-unstable";
    flake-parts.url = "github:hercules-ci/flake-parts";
    devshell.url = "github:numtide/devshell";
    bun2nix = {
      url = "github:baileyluTCD/bun2nix";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    # The release the site describes: its docs, examples and config compiler are read from this
    # source, and its program serves the site in the checks. `stable` only moves to releases.
    upstreamer.url = "github:GustavoWidman/upstreamer/stable";
  };

  outputs =
    inputs@{ flake-parts, devshell, ... }:
    flake-parts.lib.mkFlake { inherit inputs; } {
      # nixpkgs no longer evaluates for x86_64-darwin
      systems = [
        "aarch64-darwin"
        "aarch64-linux"
        "x86_64-linux"
      ];
      imports = [
        devshell.flakeModule
        (import ./nix/upstreamer.nix inputs)
        (import ./nix/engine.nix inputs)
        (import ./nix/site.nix inputs)
        (import ./nix/module.nix inputs)
        (import ./nix/shell.nix inputs)
      ];
    };
}
