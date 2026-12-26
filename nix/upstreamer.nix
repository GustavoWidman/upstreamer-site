# The release of upstreamer the site describes: its program, as people download it.
{ upstreamer, ... }:
{
  perSystem =
    { pkgs, lib, ... }:
    let
      release = pkgs.callPackage ./release.nix { };
      source = (lib.importTOML "${upstreamer}/Cargo.toml").package.version;
    in
    {
      packages = { inherit release; };

      # The source the docs are made from and the program they are checked with.
      checks.versions =
        assert lib.assertMsg (
          source == release.version
        ) "upstreamer's source is ${source} and its program ${release.version}: run scripts/bump";
        pkgs.emptyFile;
    };
}
