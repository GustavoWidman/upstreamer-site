# The development shell. `nix/engine.nix` adds the Rust toolchain.
{ upstreamer, ... }:
{
  perSystem =
    {
      pkgs,
      lib,
      self',
      ...
    }:
    {
      devshells.default = {
        packages = with pkgs; [
          binaryen
          brotli
          bun
          curl
          self'.packages.release
          shellcheck
          wasm-bindgen-cli
        ];
        env = [
          {
            name = "UPSTREAMER_SRC";
            value = "${upstreamer}";
          }
          {
            name = "UPSTREAMER_BIN";
            value = lib.getExe self'.packages.release;
          }
        ];
        motd = "";
      };
    };
}
