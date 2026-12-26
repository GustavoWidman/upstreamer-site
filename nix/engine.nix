# The engine: upstreamer's config compiler and router as WebAssembly, and its test suite.
{ upstreamer, ... }:
{
  perSystem =
    {
      pkgs,
      lib,
      self',
      system,
      ...
    }:
    let
      toolchain = import ./toolchain.nix { inherit lib upstreamer system; };
      craneLib = (upstreamer.inputs.crane.mkLib pkgs).overrideToolchain (_: toolchain);

      source =
        extra:
        lib.fileset.toSource {
          root = ../engine;
          fileset = lib.fileset.unions (
            [
              ../engine/Cargo.lock
              ../engine/Cargo.toml
              ../engine/build.rs
              ../engine/build.sh
              ../engine/pins.rs
              ../engine/rustc-hash
              ../engine/src
            ]
            ++ extra
          );
        };

      args = {
        pname = "upstreamer-site-engine";
        version = "0.1.0";
        strictDeps = true;
        # The engine is one crate and a few small ones, so there is no separate build of them.
        cargoArtifacts = null;
        doInstallCargoArtifacts = false;
        # build.sh compiles the standard library too, whose crates have a lockfile of their own.
        cargoVendorDir = craneLib.vendorMultipleCargoDeps {
          cargoLockList = [
            ../engine/Cargo.lock
            ./library.lock
          ];
        };
        UPSTREAMER_SRC = "${upstreamer}";
      };
    in
    {
      # What `build.sh` writes to engine/pkg.
      packages.engine = craneLib.mkCargoDerivation (
        args
        // {
          src = source [ ];
          nativeBuildInputs = [
            pkgs.binaryen
            pkgs.brotli
            pkgs.wasm-bindgen-cli
          ];
          buildPhaseCargoCommand = ''
            library=$(rustc --print sysroot)/lib/rustlib/src/rust/library/Cargo.lock
            if ! cmp "$library" ${./library.lock}; then
              echo "nix/library.lock is of another toolchain: run scripts/bump" >&2
              exit 1
            fi
            bash build.sh
          '';
          installPhaseCommand = "cp -R pkg $out";
          dontFixup = true;
          # A page must not name paths of the machine that built it.
          allowedReferences = [ ];
        }
      );

      # Compares the engine with the released program, natively and as WebAssembly.
      checks.engine = craneLib.cargoTest (
        args
        // {
          src = source [
            ../engine/examples
            ../engine/tests
          ];
          CARGO_PROFILE = "dev";
          UPSTREAMER_BIN = lib.getExe self'.packages.release;
          nativeBuildInputs = [
            pkgs.bun
            pkgs.curl
          ];
          preBuild = "cp -R ${self'.packages.engine} pkg";
          __darwinAllowLocalNetworking = true;
        }
      );

      devshells.default.packages = [ toolchain ];
    };
}
