---
title: What upstreamer is
summary: A reverse proxy and web server in one program, set up with one small file.
---

upstreamer stands between the internet and your apps. It accepts connections, terminates TLS, picks the site a request is for, and then forwards the request to an app, serves a file, or answers by itself.

It speaks HTTP/1.1, HTTP/2, and HTTP/3. It gets and renews its own certificates. It balances load over several origins, checks their health, keeps their responses, puts a login in front of them, and limits how fast a client may ask. What is not HTTP, such as a database or a VPN, it [passes on as it comes](/docs/forwards).

Here is a whole config. It serves an app over HTTPS with a certificate from Let's Encrypt:

```toml
version = 1

[[sites]]
name = "app"
hosts = ["app.example.com"]
tls.acme.email = "you@example.com"
routes = [{ proxy = "http://127.0.0.1:3000" }]
```

## What to know before you choose it

- **It is young.** Every config states the version of the format it is written in, so a later format cannot be mistaken for this one.
- **It has no plugins.** Everything it does is in [the config reference](/docs/config).
- **It does not run scripts,** CGI, or FastCGI.
- **Its certificates come from HTTP-01 or TLS-ALPN-01.** A wildcard certificate needs another tool, which hands upstreamer the files.
- **It runs on Linux and on Macs with Apple silicon.** Upgrades without a restart work on Linux only.

## Where to go next

[Install it](/docs/install), then [put your first site online](/docs/first-site). If you run nginx or Caddy today, start with [coming from nginx](/docs/from-nginx) or [coming from Caddy](/docs/from-caddy).
