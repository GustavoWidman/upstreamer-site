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

  program =
    version: hash:
    pkgs.fetchurl {
      url = "https://github.com/GustavoWidman/upstreamer/releases/download/v${version}/upstreamer-x86_64-linux";
      sha256 = hash;
    };
  releases = pkgs.runCommand "releases" { } (
    lib.concatStrings (
      lib.mapAttrsToList
        (version: hash: ''
          mkdir -p $out/${version}
          cp ${program version hash} $out/${version}/upstreamer-x86_64-linux
          echo "${hash}  upstreamer-x86_64-linux" >$out/${version}/SHA256SUMS
        '')
        {
          "0.13.0" = "5ef886b01d59a334c5843e4502ff475725750ae19fc8158df17eeaa3cbce570b";
          "0.13.1" = "7f1db104f71f95eef172633894b28e0a8c3e1c9af67c14623a036ffb446ab75b";
        }
    )
  );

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
            "SCREENS=/tmp/screens JOBS=5 python3 ${install}/test/scenarios.py ${releases} "
            "--containers podman ${tools} ${only} 2>&1 | tee /tmp/log >/dev/console",
            timeout=2400,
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
        program = arm.fetchurl {
          url = "https://github.com/GustavoWidman/upstreamer/releases/download/v0.13.1/upstreamer-aarch64-linux";
          sha256 = "10b40e76a644016c2fde13c0d170d382ed415534866145df94c5bb7f832cb450";
        };
        older = arm.fetchurl {
          url = "https://github.com/GustavoWidman/upstreamer/releases/download/v0.13.0/upstreamer-aarch64-linux";
          sha256 = "ddffd6cc9c93c529a303fa256b14be33b603fedb50a416ff3cd6458eaf5e3133";
        };
      }
      ''
        for release in 0.13.0:$older 0.13.1:$program; do
          mkdir -p releases/''${release%%:*}
          cp ''${release#*:} releases/''${release%%:*}/upstreamer-aarch64-linux
          (cd releases/''${release%%:*} && sha256sum upstreamer-aarch64-linux >SHA256SUMS)
        done
        mkdir -p $out
        status=0
        SYSTEM_PATH=$PATH JOBS=4 python3 ${install}/test/scenarios.py releases sh: dash: bash: zsh: >$out/log 2>&1 ||
          status=$?
        echo $status >$out/status
      '';
}
