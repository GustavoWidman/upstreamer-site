# services.upstreamer-site, and the checks of a host that uses it.
{
  self,
  nixpkgs,
  upstreamer,
  ...
}:
{
  flake.nixosModules.default =
    {
      config,
      options,
      lib,
      pkgs,
      ...
    }:
    let
      cfg = config.services.upstreamer-site;
      # upstreamer's own NixOS module declares services.upstreamer, and a host takes that module
      # from the release it runs. Defining an option nobody declares fails even under a false
      # mkIf, so without it the assertion below is all there is.
      hasUpstreamer = options ? services.upstreamer.virtualHosts;
    in
    {
      options.services.upstreamer-site = {
        enable = lib.mkEnableOption "the public site of upstreamer, served by upstreamer";

        package = lib.mkOption {
          type = lib.types.package;
          default = self.packages.${pkgs.stdenv.hostPlatform.system}.default;
          defaultText = lib.literalExpression "upstreamer-site.packages.\${system}.default";
          description = ''
            The built site: its files in `site/`, and in `upstreamer/main.json` the routes that
            serve them.
          '';
        };

        domains = lib.mkOption {
          type = lib.types.listOf lib.types.str;
          default = [ ];
          example = [ "upstreamer.example.com" ];
          description = ''
            The hosts that serve the site. Each becomes a virtual host in
            `services.upstreamer.virtualHosts` whose only route includes the site's own. Its
            certificate and its other settings go in the same virtual host, and its DNS records
            are up to you.
          '';
        };
      };

      config = lib.mkIf cfg.enable (
        lib.mkMerge (
          [
            {
              assertions = [
                {
                  assertion = hasUpstreamer;
                  message = ''
                    services.upstreamer-site needs upstreamer's NixOS module: add its
                    nixosModules.default to the host's imports.
                  '';
                }
              ];
            }
          ]
          ++ lib.optional hasUpstreamer {
            services.upstreamer = {
              enable = lib.mkDefault true;
              virtualHosts = lib.genAttrs cfg.domains (_: {
                routes = [ { include = "${cfg.package}/upstreamer/main.json"; } ];
              });
            };
          }
        )
      );
    };

  perSystem =
    {
      pkgs,
      lib,
      self',
      system,
      ...
    }:
    let
      # The released program in place of upstreamer's package, which a host builds from source or
      # takes from a cache.
      program = {
        services.upstreamer.package = self'.packages.release;
      };
    in
    {
      checks = lib.optionalAttrs pkgs.stdenv.hostPlatform.isLinux (
        {
          # Evaluates the module on a host, and has upstreamer check the config it comes to.
          module =
            let
              host =
                modules:
                (nixpkgs.lib.nixosSystem {
                  modules = [
                    self.nixosModules.default
                    {
                      boot.isContainer = true;
                      system.stateVersion = "26.05";
                      nixpkgs.hostPlatform = system;
                      services.upstreamer-site.enable = true;
                    }
                  ]
                  ++ modules;
                }).config;
              failed = config: map (a: a.message) (lib.filter (a: !a.assertion) config.assertions);
              domains = [
                "a.example.com"
                "b.example.com"
              ];

              site = host [
                upstreamer.nixosModules.default
                program
                {
                  services.upstreamer-site.domains = domains;
                  services.upstreamer.virtualHosts = lib.genAttrs domains (_: {
                    tls.enable = false;
                  });
                }
              ];
              nowhere = host [ upstreamer.nixosModules.default ];
              withoutUpstreamer = host [ { services.upstreamer-site.domains = domains; } ];
            in
            assert failed site == [ ];
            assert site.services.upstreamer.enable;
            assert lib.attrNames site.services.upstreamer.virtualHosts == domains;
            assert nowhere.services.upstreamer.virtualHosts == { };
            assert lib.length (failed withoutUpstreamer) == 1;
            pkgs.runCommand "upstreamer-site-module" { } ''
              grep -q '${self'.packages.default}/upstreamer/main.json' ${site.services.upstreamer.configFile}
              touch $out
            '';
        }
        # The other linux machines of the workflows have no KVM.
        // lib.optionalAttrs (system == "x86_64-linux") {
          nixos = pkgs.testers.runNixOSTest (
            import ./test.nix {
              modules = [
                self.nixosModules.default
                upstreamer.nixosModules.default
                program
              ];
            }
          );
        }
      );
    };
}
