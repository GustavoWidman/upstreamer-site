# AGENTS.md

The public site of [upstreamer](https://github.com/GustavoWidman/upstreamer): landing page, docs,
config playground and the installer that `curl … | sh` runs. A static build that upstreamer serves.

## Layout

| path | what |
|---|---|
| `engine/` | Rust crate: upstreamer's own config compiler and router as WebAssembly, for the playground and for checking every example in the docs |
| `install/` | `install.sh`, the installer and its tests |
| `src/` | the Astro site |
| `docs/` | the guides, in Markdown |
| `nix/` | packages, checks and the NixOS module |

## Rules

- The flake input `upstreamer` is the one source of upstreamer's version, docs, examples, benchmark
  numbers and config schema. Never copy a fact out of it by hand: read it from `UPSTREAMER_SRC`.
- Every config shown on the site passes the engine's check when the site is built.
- Comments and commits describe the code to a stranger. Conventional commits with a scope.
- `main` only changes through a pull request once the repository is public.
