# upstreamer-site

the front door of a reverse proxy, held open by the reverse proxy.

this is the site of [upstreamer](https://github.com/GustavoWidman/upstreamer):
the landing page, the docs, a playground for configs, and the installer behind
`curl -fsSL https://upstreamer.r3dlust.com | sh`. it lives at
[upstreamer.r3dlust.com](https://upstreamer.r3dlust.com) and
[upstreamer.guswid.com](https://upstreamer.guswid.com), it is a pile of static
files, and upstreamer is what serves them.

![the landing page: a turbine drawn in characters beside the words "a fast reverse proxy in rust. nginx had a good run."](public/card.png)

## one address, two answers

`/` sends the page to a browser and the installer to `curl` and `wget`. the
routes tell them apart by `User-Agent`, and the answer says so in `Vary` and
stays out of shared caches, so nobody pipes a landing page into their shell.
`/install.sh` is the installer for everyone, for people who read scripts
before running them.

those routes are part of the build. `astro build` writes the files to
`dist/site` and an upstreamer route fragment to `dist/upstreamer/main.json`,
with the redirects, the cache headers, the content policy and the error page.
every file gets its `ETag` and its brotli, zstd and gzip copies at build time,
so the server compresses nothing while someone waits.

## where the facts come from

the flake input `upstreamer` points at the newest release, and the site reads
that release's own source:

- the config reference and the benchmarks page are its `docs/config.md` and
  `docs/benchmarks.md`. the numbers on the landing page come from the same
  file.
- the config that builds up on the landing page is compiled by its config
  compiler while the site builds, one step at a time.
- the guides in `docs/` are written by hand, and the package's build runs the
  released `upstreamer check` over every example in them. a key that a release
  renames fails the build.

moving to a new release is one command, `scripts/bump`.

## the playground

the playground checks a config and follows requests through it with
upstreamer's own code, compiled to webassembly. nothing is sent to a server.

`engine/` is the crate that does it. upstreamer is a program, not a library,
so `engine/build.rs` cuts the config compiler and the router out of its source,
byte for byte, and leaves the sockets behind. what a browser can't have is
stood in for: origins that always answer, a list of files the visitor makes up.

every function the crate stands in for is pinned by a fingerprint of its text
in `engine/pins.rs`. a release that changes one fails the build and names the
file to read. the tests start the released program next to the engine, send
both the same requests and compare what comes back, down to the step and the
headers.

the traffic view is a simulation, and says so: one worker, made-up origins,
real routing.

## the installer

`install/install.sh` is one posix shell script. it downloads a release from
github, compares it with the `SHA256SUMS` next to it, and installs it for one
user or for the machine, with a systemd unit if you want one. run again, it
offers to update, to move to another version, or to remove everything it put
there.

its tests run those paths in throwaway homes, in every shell the machine has. on
linux they also run in containers of debian, ubuntu, fedora, alpine and arch,
and in virtual machines with a real systemd.

```bash
# lint, the paths that stay inside a home, and one round trip to github
install/test.sh

# containers and virtual machines, on nix builders
install/test.sh linux
```

## serving it

the flake exports `nixosModules.default`. it needs upstreamer's own module on
the same host, and adds one virtual host per domain:

```nix
{
  imports = [
    upstreamer.nixosModules.default
    upstreamer-site.nixosModules.default
  ];

  services.upstreamer-site = {
    enable = true;
    domains = [ "upstreamer.example.com" ];
  };

  # certificates and everything else about the host stay in upstreamer's module
  services.upstreamer.virtualHosts."upstreamer.example.com".tls.acme.email = "you@example.com";
}
```

without nixos, `nix build` leaves the site in `result/`, and any upstreamer
can include `result/upstreamer/main.json` as the routes of a site.

## hacking on it

```bash
nix develop                          # the toolchain, and the released upstreamer

engine/build.sh                      # the playground's engine, once and after changes to it
bun install
bun run dev                          # the pages, without upstreamer's routes

bun run build && bun run preview     # the real thing, served by upstreamer on port 4321
```

`bun run dev` doesn't know about the routes, so `/` is always the page there.
the preview is the one to trust.

```bash
bun test ./src ./scripts             # the playground's model, the docs' plumbing
bun run check && bun run lint        # types and lint
bun run check:examples               # every config in the docs
bun run check:site                   # what the built site answers, and every link in it
(cd engine && cargo test)            # the engine against the released program
nix flake check                      # all of it, plus the module in a vm on linux
```

## file structure

```text
.
├── .github/           # checks for every pull request, releases to the cache
├── docs/              # the guides
├── engine/            # upstreamer's config compiler and router, as webassembly
│   ├── build.rs       # what it takes from upstreamer's source
│   └── pins.rs        # what has to be read again when upstreamer changes
├── install/           # the installer and its tests
├── nix/               # the package, the module and the checks
├── public/            # the icon and the picture of shared links
├── scripts/           # bump, preview and the two checks
└── src/
    ├── landing/       # the front page
    ├── machine/       # draws lit solids as characters, in webgl
    ├── playground/    # the editor, the shaft and the traffic
    ├── upstreamer/    # the routes the site is served with
    └── pages/, layouts/, components/, styles/, lib/, data/
```

## releases

a pull request raises the version in `package.json`, or carries the
`no-release` label. its commits follow conventional commits. once a new
version lands on `main`, ci builds the site for x86_64-linux and
aarch64-linux, pushes both to `https://cache.r3dlust.com`, tags the release
and moves the `stable` branch to it. a host that follows `stable` never builds
the site.

---

if the site is down, that's a bad day for the site and a worse one for
upstreamer.
