# The installer's tests that need no container: shellcheck, and every scenario that stays inside a
# home, in four shells. `install/test.sh` finds the releases in its cache, so it downloads nothing.
{
  lib,
  stdenvNoCC,
  fetchurl,
  writeText,
  linkFarm,
  curl,
  dash,
  python3,
  shellcheck,
  zsh,
}:
let
  inherit (stdenvNoCC.hostPlatform) system;
  asset = "upstreamer-${system}";
  releases = linkFarm "upstreamer-installer-test" (
    lib.concatMap
      (release: [
        {
          name = "${release.version}/${asset}";
          path = fetchurl {
            url = "https://github.com/GustavoWidman/upstreamer/releases/download/v${release.version}/${asset}";
            sha256 = release.sha256.${system};
          };
        }
        {
          name = "${release.version}/SHA256SUMS";
          path = writeText "SHA256SUMS" "${release.sha256.${system}}  ${asset}\n";
        }
      ])
      [
        (lib.importJSON ../install/test/older.json)
        (lib.importJSON ./release.json)
      ]
  );
in
stdenvNoCC.mkDerivation {
  name = "upstreamer-site-installer";
  src = lib.fileset.toSource {
    root = ../.;
    fileset = lib.fileset.unions [
      ../install
      ./release.json
    ];
  };
  nativeBuildInputs = [
    curl
    dash
    python3
    shellcheck
    zsh
  ];
  buildPhase = ''
    runHook preBuild
    export XDG_CACHE_HOME=$TMPDIR/cache SYSTEM_PATH=$PATH JOBS=4
    mkdir $XDG_CACHE_HOME
    ln -s ${releases} $XDG_CACHE_HOME/upstreamer-installer-test
    sh install/test.sh lint here
    runHook postBuild
  '';
  installPhase = "touch $out";
  dontFixup = true;
  __darwinAllowLocalNetworking = true;
}
