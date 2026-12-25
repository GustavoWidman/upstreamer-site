---
title: Your first site
summary: Put an app behind upstreamer, then give it a name and a certificate.
---

You will put a local app behind upstreamer, see upstreamer catch a mistake, and then serve the app over HTTPS.

You need upstreamer [installed](/docs/install) and an app that listens on a port. If you have none at hand, `python3 -m http.server 3000` works.

## Proxy to the app

1. Write this to `upstreamer.toml`:

   ```toml
   version = 1
   listen.http = ["127.0.0.1:8080"]

   [[sites]]
   name = "app"
   hosts = ["*"]
   routes = [{ proxy = "http://127.0.0.1:3000" }]
   ```

2. Run it:

   ```sh
   upstreamer run upstreamer.toml
   ```

3. Open `http://127.0.0.1:8080`. You see your app.

`hosts = ["*"]` answers any name. `routes` is a list of steps, and this list has one step, which forwards every request to port 3000.

## Make a mistake

Change `proxy` to `prox` and check the file:

```sh
upstreamer check upstreamer.toml
```

upstreamer names the value, the site and step it is in, and the line:

```toml error
version = 1
listen.http = ["127.0.0.1:8080"]

[[sites]]
name = "app"
hosts = ["*"]
routes = [{ prox = "http://127.0.0.1:3000" }]
```

A key it does not know is always an error. Change it back before you go on.

## Serve files beside the app

Steps run from top to bottom, and the first one that answers ends the request. Put a step for `/assets/` ahead of the proxy:

```toml
version = 1
listen.http = ["127.0.0.1:8080"]

[[sites]]
name = "app"
hosts = ["*"]
routes = [
  { when.path = "/assets/*", files.root = "/srv/app" },
  { proxy = "http://127.0.0.1:3000" },
]
```

A request for `/assets/logo.svg` now gets the file `/srv/app/assets/logo.svg`. Every other request still reaches the app.

Tell the running upstreamer to read the file again:

```sh
kill -HUP $(pgrep -x upstreamer)
```

Open connections stay open. If the new config has a mistake, upstreamer logs it and keeps serving the old one.

## Go online

On a server with a public address, point `app.example.com` at it, then replace the first lines:

```toml
version = 1

[[sites]]
name = "app"
hosts = ["app.example.com"]
tls.acme.email = "you@example.com"
routes = [
  { when.path = "/assets/*", files.root = "/srv/app" },
  { proxy = "http://127.0.0.1:3000" },
]
```

Without `listen`, upstreamer uses port 80 and port 443. It asks Let's Encrypt for a certificate, sends plain HTTP requests on to HTTPS, and serves HTTP/3 on the same port.

To keep it running after you log out, [run it as a service](/docs/service).
