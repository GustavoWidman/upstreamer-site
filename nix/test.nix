# A host with services.upstreamer-site, booted: a browser gets the page and curl the installer.
{ modules }:
let
  domain = "site.example.test";
in
{
  name = "upstreamer-site";

  nodes.machine =
    { pkgs, ... }:
    {
      imports = modules;
      services.upstreamer-site = {
        enable = true;
        domains = [ domain ];
      };
      services.upstreamer.virtualHosts.${domain}.tls.enable = false;
      networking.hosts."127.0.0.1" = [ domain ];
      environment.systemPackages = [ pkgs.curl ];
    };

  testScript = ''
    machine.wait_for_unit("upstreamer.service")
    machine.wait_for_open_port(80)

    def get(path, agent="Mozilla/5.0"):
        return machine.succeed(f"curl -fsS -A '{agent}' http://${domain}{path}")

    assert "<!doctype html>" in get("/").lower()
    assert "<!doctype html>" in get("/docs").lower()
    installer = get("/", "curl/8.7.1")
    assert installer.startswith("#!/bin/sh")
    assert installer == get("/install.sh")
    missing = machine.succeed("curl -sS -o /dev/null -w '%{http_code}' http://${domain}/nothing")
    assert missing == "404", missing
  '';
}
