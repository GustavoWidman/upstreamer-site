# The installer's scenarios in containers of the distributions it is for, inside a NixOS test VM,
# so they run on any machine or remote builder that nix can use, with nothing else installed.
#
# The programs are the real ones of the releases; the images are pinned by their digests.
{ pkgs, arm ? null }:
let
  inherit (pkgs) lib;

  image =
    name: tag: digest: hash:
    pkgs.dockerTools.pullImage {
      imageName = name;
      finalImageName = name;
      finalImageTag = tag;
      imageDigest = "sha256:${digest}";
      arch = "amd64";
      inherit hash;
    };
  archlinux =
    image "docker.io/library/archlinux" "latest"
      "ff915a70e9b20e35d4bd0b596df4d5955ad252c3df03b9fcc8f71890ea5ae334"
      "sha256-cXPOIAjtMVgdQ71XRLgfbioK03743zh3q42HBgD5e+k=";
  distributions = [
    (image "docker.io/library/debian" "13-slim"
      "faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979"
      "sha256-YvKCQcOzzr6eYiImsKJIJ3Fpv4DZb4cj+MxXeDZm9RM="
    )
    (image "docker.io/library/ubuntu" "24.04"
      "541f4bc68ba6724c7bbf055e3f8e9fd1be134f690a5521a22e7904249ed82f09"
      "sha256-wCX9/hPwFGkLIxgfTIB4OC49WisSHOv/X9Hh8tSr+u0="
    )
    (image "docker.io/library/fedora" "43"
      "f01112b9a1f1d0504ad962d9adfa401425033f8ab067e0a821904ebdde5b8ca5"
      "sha256-NRS8k3DdAl2cVhK+buu4Ypxh8oyx1t7qY26svItC6jY="
    )
    (image "docker.io/library/alpine" "3.23"
      "469c9ea410b9215eaee7976ba6c0639039b444be8e5d638f7abbada189971eb2"
      "sha256-DT8KqBF8gCUehPICE1HhKceHbSZIM69p5FvuJn5YiGk="
    )
    archlinux
  ];
  # systemd 255, 252 (which does not know Type=notify-reload) and the newest
  withSystemd = [
    (image "docker.io/jrei/systemd-ubuntu" "24.04"
      "725327668e75390cc72d390f581a1284d10fba91595372e6bf2127efe42958df"
      "sha256-x8VMn16G5FAQI1G6XcrUHtbPea4nrfUC0WxyERsureQ="
    )
    (image "docker.io/almalinux/9-init" "latest"
      "6de7473609dba81c4d4dd93e47deebb7fbb0fa2c5bc79f965b024b67ad8ec5b9"
      "sha256-xvKi2bsPum3KNOMW0p0mD8ZP6lHuOx+T81SN7cIzrJY="
    )
    archlinux
  ];

  # the newest release, which the site follows, and one before it
  newest = lib.importJSON ../../nix/release.json;
  older = lib.importJSON ./older.json;
  # as install/test.sh keeps them: <version>/<the release's files>
  releases =
    pkgs:
    let
      inherit (pkgs.stdenv.hostPlatform) system;
      asset = "upstreamer-${system}";
    in
    pkgs.linkFarm "releases" (
      lib.concatMap (release: [
        {
          name = "${release.version}/${asset}";
          path = pkgs.fetchurl {
            url = "https://github.com/GustavoWidman/upstreamer/releases/download/v${release.version}/${asset}";
            sha256 = release.sha256.${system};
          };
        }
        {
          name = "${release.version}/SHA256SUMS";
          path = pkgs.writeText "SHA256SUMS" "${release.sha256.${system}}  ${asset}\n";
        }
      ]) [ older newest ]
    );
  scenarios = pkgs: "python3 ${install}/test/scenarios.py ${releases pkgs} ${older.version} ${newest.version}";

  # wget's own tests do not pass in a static build
  wget = pkgs.pkgsStatic.wget.overrideAttrs { doCheck = false; };
  # For the images that lack them. ubuntu gets wget alone, so GNU wget is tried too.
  tools = pkgs.runCommand "tools" { } ''
    install -D -t $out ${lib.getExe pkgs.pkgsStatic.curl} ${lib.getExe wget} \
      ${pkgs.pkgsStatic.doas}/bin/doas
  '';

  install = lib.fileset.toSource {
    root = ../.;
    fileset = lib.fileset.unions [
      ../install.sh
      ./box.py
      ./host.py
      ./scenarios.py
    ];
  };

  vm =
    name: images: only:
    pkgs.testers.runNixOSTest {
      name = "installer-${name}";
      skipTypeCheck = true;
      nodes.machine = {
        virtualisation = {
          podman.enable = true;
          cores = 6;
          memorySize = 6144;
          diskSize = 16384;
          # the machine ends without a word when it resets, so qemu says who asked for it
          qemu.options = [ "-trace enable=qemu_system_shutdown_request" ];
        };
        networking.firewall.enable = false;
        documentation.enable = false;
        environment.systemPackages = [ pkgs.python3 ];
      };
      testScript = ''
        machine.wait_for_unit("multi-user.target")
        machine.succeed("printf '%s\\n' ${toString images} | xargs -P 4 -n 1 podman load --quiet --input")
        status, _ = machine.execute(
            "mkdir -p /tmp/screens /tmp/run && cd /tmp/run && set -o pipefail && "
            "SCREENS=/tmp/screens JOBS=5 ${scenarios pkgs} "
            "--containers podman ${tools} ${only} 2>&1 | tee /tmp/log >/dev/ttyS0",
            timeout=5400,
        )
        # a failure is in the result too, with its log, so it can be read there
        machine.succeed(f"echo {status} >/tmp/status")
        for name in ("log", "status", "screens"):
            machine.copy_from_machine(f"/tmp/{name}")
      '';
    };
in
{
  distributions = vm "distributions" distributions "debian: ubuntu: fedora: alpine: archlinux:";
  systemd = vm "systemd" withSystemd "systemd";
  # the same service, with the installer killed at every step
  interrupted = vm "interrupted" (lib.take 2 withSystemd) "interrupted";

  # 64-bit arm, without a virtual machine: the scenarios that stay in a home, in nix's own sandbox.
  arm =
    arm.runCommand "installer-arm"
      {
        nativeBuildInputs = with arm; [ python3 dash zsh curl ];
      }
      ''
        mkdir -p $out
        status=0
        SYSTEM_PATH=$PATH JOBS=4 ${scenarios arm} sh: dash: bash: zsh: >$out/log 2>&1 ||
          status=$?
        echo $status >$out/status
      '';
}
