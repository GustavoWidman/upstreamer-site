# The npm packages `bun.lock` pins, in the form `bun2nix.fetchBunDeps` takes: an attribute
# `<name>@<version>` for each. The lockfile lists the native binaries of every platform; those of
# another one than the host's are left out.
{ lib, stdenvNoCC }:
let
  inherit (stdenvNoCC.hostPlatform) isDarwin isAarch64;
  host = {
    os = if isDarwin then "darwin" else "linux";
    cpu = if isAarch64 then "arm64" else "x64";
    libc = "glibc";
  };

  # bun.lock is JSON with trailing commas, one package a line:
  # "key": ["name@version", "registry", { "os": …, "cpu": …, "libc": … }, "sha512-…"],
  lines = lib.splitString "\n" (builtins.readFile ../bun.lock);
  entries = lib.concatMap (
    line:
    let
      entry = builtins.match " *\"[^\"]+\": (\\[.*]),?" line;
    in
    lib.optional (entry != null) (
      builtins.fromJSON (builtins.replaceStrings [ ", ]" ", }" ] [ " ]" " }" ] (lib.head entry))
    )
  ) lines;

  isOurs =
    entry:
    lib.all (
      field:
      let
        wanted = lib.toList ((lib.elemAt entry 2).${field} or host.${field});
      in
      lib.elem host.${field} wanted || lib.any (lib.hasPrefix "!") wanted
    ) (lib.attrNames host);

  tarball =
    fetchurl: entry:
    let
      id = lib.head entry;
      parts = builtins.match "(@?[^@]+)@([^:]+)" id;
      name = lib.head parts;
    in
    assert lib.assertMsg (
      parts != null && lib.length entry == 4 && lib.elemAt entry 1 == ""
    ) "nix/npm.nix only knows packages of the npm registry, and ${id} is not one";
    lib.nameValuePair id (fetchurl {
      url = "https://registry.npmjs.org/${name}/-/${baseNameOf name}-${lib.last parts}.tgz";
      hash = lib.last entry;
    });
in
{ fetchurl }:
lib.listToAttrs (map (tarball fetchurl) (lib.filter isOurs entries))
