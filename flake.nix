{
  description = "upstreamer-site: the landing page, docs, config playground and installer of upstreamer";

  inputs = {
    nixpkgs.url = "github:nixos/nixpkgs/nixos-unstable";
    flake-parts.url = "github:hercules-ci/flake-parts";
    devshell.url = "github:numtide/devshell";
    # The release the site describes: its docs, examples and config compiler are read from this
    # source, and its program serves the site in the checks. `stable` only moves to releases.
    upstreamer.url = "github:GustavoWidman/upstreamer/stable";
  };

  outputs =
    inputs@{
      flake-parts,
      devshell,
      upstreamer,
      ...
    }:
    flake-parts.lib.mkFlake { inherit inputs; } {
      # nixpkgs no longer evaluates for x86_64-darwin
      systems = [
        "aarch64-darwin"
        "aarch64-linux"
        "x86_64-linux"
      ];
      imports = [ devshell.flakeModule ];

      perSystem =
        { pkgs, ... }:
        let
          release = pkgs.callPackage ./nix/release.nix { };
        in
        {
          packages = { inherit release; };

          devshells.default = {
            packages = with pkgs; [
              bun
              binaryen
              shellcheck
              wasm-bindgen-cli
              release
            ];
            env = [
              {
                name = "UPSTREAMER_SRC";
                value = "${upstreamer}";
              }
            ];
            motd = "";
          };
        };
    };
}
