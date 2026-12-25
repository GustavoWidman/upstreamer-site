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
        {
          pkgs,
          lib,
          system,
          ...
        }:
        let
          release = pkgs.callPackage ./nix/release.nix { };
          toolchain = import ./nix/toolchain.nix { inherit upstreamer system; };
        in
        {
          packages = { inherit release; };

          # The source the docs are made from and the program they are checked with.
          checks.versions =
            let
              source = (lib.importTOML "${upstreamer}/Cargo.toml").package.version;
            in
            assert lib.assertMsg (
              source == release.version
            ) "upstreamer's source is ${source} and its program ${release.version}: run scripts/bump";
            pkgs.emptyFile;

          devshells.default = {
            packages = with pkgs; [
              binaryen
              brotli
              bun
              curl
              release
              shellcheck
              toolchain
              wasm-bindgen-cli
            ];
            env = [
              {
                name = "UPSTREAMER_SRC";
                value = "${upstreamer}";
              }
              {
                name = "UPSTREAMER_BIN";
                value = lib.getExe release;
              }
            ];
            motd = "";
          };
        };
    };
}
