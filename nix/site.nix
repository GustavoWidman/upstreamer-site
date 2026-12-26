# The site as one package, and the checks of what its build does not look at.
{ bun2nix, upstreamer, ... }:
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
      inherit (self'.packages) engine node-modules release;

      # What the build reads: the pages, and the files outside `src/` they are made of.
      inputs = [
        ../astro.config.ts
        ../docs
        ../install/install.sh
        ../package.json
        ../public
        ../scripts
        ../src
        ../tsconfig.json
        ./release.json
      ];

      env = {
        ASTRO_TELEMETRY_DISABLED = "1";
        UPSTREAMER_SRC = "${upstreamer}";
        UPSTREAMER_BIN = lib.getExe release;
      }
      // lib.optionalAttrs pkgs.stdenv.hostPlatform.isLinux {
        # The native modules of npm packages (rolldown) link libstdc++ and libgcc_s.
        LD_LIBRARY_PATH = lib.makeLibraryPath [ pkgs.stdenv.cc.cc.lib ];
      };

      # The packages are links into the store; the directory itself is where Astro and Vite keep
      # their caches.
      installInputs = ''
        export HOME=$TMPDIR
        mkdir node_modules
        ln -s ${node-modules}/* ${node-modules}/.b* node_modules/
        cp -R ${engine} engine/pkg
      '';
    in
    {
      packages.node-modules = pkgs.callPackage ./node-modules.nix {
        bun2nix = bun2nix.packages.${system}.default;
        npm = pkgs.callPackage ./npm.nix { };
      };

      # `dist/` of `astro build`: the pages in site/, their routes in upstreamer/main.json.
      packages.default = pkgs.stdenvNoCC.mkDerivation {
        pname = "upstreamer-site";
        inherit (lib.importJSON ../package.json) version;
        src = lib.fileset.toSource {
          root = ../.;
          fileset = lib.fileset.unions inputs;
        };

        nativeBuildInputs = [
          pkgs.bun
          release
        ];
        inherit env;

        # The routes name files by absolute path: those of the installed site.
        buildPhase = ''
          runHook preBuild
          mkdir -p engine
          ${installInputs}
          SITE_SERVE_ROOT=$out bun --bun run build
          runHook postBuild
        '';

        doCheck = true;
        checkPhase = ''
          runHook preCheck
          bun run check:examples
          runHook postCheck
        '';

        installPhase = ''
          runHook preInstall
          cp -R dist $out
          runHook postInstall
        '';

        # After the install, because upstreamer serves the files from where the routes say.
        doInstallCheck = true;
        installCheckPhase = ''
          runHook preInstallCheck
          bun run check:site
          runHook postInstallCheck
        '';
        __darwinAllowLocalNetworking = true;

        dontFixup = true;
        # A server that takes the site from a cache downloads nothing else.
        allowedReferences = [ "out" ];

        meta = {
          description = "The site of upstreamer: static files and the routes upstreamer serves them by";
          homepage = "https://upstreamer.r3dlust.com";
          license = lib.licenses.mit;
          platforms = lib.platforms.unix;
        };
      };

      checks = {
        # Types, lint, format and the tests of the pages' scripts.
        source = pkgs.stdenvNoCC.mkDerivation {
          name = "upstreamer-site-source";
          src = ../.;
          nativeBuildInputs = [ pkgs.bun ];
          inherit env;
          buildPhase = ''
            runHook preBuild
            ${installInputs}
            bun --bun run lint
            bun --bun run format --check
            bun --bun run check
            bun test --pass-with-no-tests ./src ./scripts
            runHook postBuild
          '';
          installPhase = "touch $out";
          dontFixup = true;
        };

        installer = pkgs.callPackage ./installer.nix { };
      };
    };
}
