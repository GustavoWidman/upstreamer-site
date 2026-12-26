---
title: Put a login in front of an app
summary: Ask Authelia, oauth2-proxy, or another auth server before a request gets to your app.
---

A `forwardAuth` step asks an auth server about each request. If the auth server answers with a 2xx status, the request goes on to the next step. If it answers anything else, the request ends there, and your app never sees it.

For names and passwords without an auth server, [upstreamer can ask itself](/docs/basic-auth).

This config has an app and the login of Authelia, each on a host of its own:

```toml
version = 1

[[sites]]
name = "auth"
hosts = ["auth.example.com"]
tls.acme.email = "you@example.com"
routes = [{ proxy = "http://127.0.0.1:9091" }]

[[sites]]
name = "app"
hosts = ["app.example.com"]
tls.acme.email = "you@example.com"

[[sites.routes]]
name = "login"
[sites.routes.forwardAuth]
to = "http://127.0.0.1:9091/api/authz/forward-auth"
copyHeaders = ["Remote-User", "Remote-Groups"]
user = "Remote-User"

[[sites.routes]]
name = "app"
proxy = "http://127.0.0.1:3000"
```

In Authelia's own configuration, `session.cookies` needs an entry with the domain `example.com` and the `authelia_url` `https://auth.example.com`.

Someone who is not logged in is sent to the login and comes back afterwards.

## Tell the app who it is

`copyHeaders` names the headers of the auth server's answer that your app gets. Here it reads the user from `Remote-User`. If your app expects another name, write both. This is how Grafana wants it:

```toml
[[sites.routes]]
[sites.routes.forwardAuth]
to = "http://127.0.0.1:9091/api/authz/forward-auth"
copyHeaders = { "X-WEBAUTH-USER" = "Remote-User" }
```

No client can send these headers itself. upstreamer removes them from every request, on every site, before the first step.

**Your app must not be reachable around upstreamer.** Whoever can connect to it directly can claim to be anyone.

`user` puts the name into [the access log](/docs/observe).

## Leave a part open

The step guards what comes after it. A step before it is open to everyone:

```toml
[[sites.routes]]
when.path = "/healthz"
proxy = "http://127.0.0.1:3000"

[[sites.routes]]
forwardAuth.to = "http://127.0.0.1:9091/api/authz/forward-auth"

[[sites.routes]]
proxy = "http://127.0.0.1:3000"
```

To guard only one part, give the step a `when` with the directory and what is in it, because `/admin/*` does not match `/admin`:

```toml
[[sites.routes]]
when.path = ["/admin", "/admin/*"]
forwardAuth.to = "http://127.0.0.1:9091/api/authz/forward-auth"

[[sites.routes]]
proxy = "http://127.0.0.1:3000"
```

Guard the whole site when you can. An app may take an odd path, such as `/public%2Fadmin`, for another one than you expect. upstreamer checks or refuses the ones that can be read in two ways, and the reference says [which apps still need care](/docs/config#what-the-origin-may-believe).

## Use oauth2-proxy

oauth2-proxy answers 401 and leaves the rest to you. An error route sends the browser to its sign-in page:

```toml
[[sites]]
name = "app"
hosts = ["app.example.com"]
tls.acme.email = "you@example.com"

[[sites.routes]]
when.path = "/oauth2/*"
proxy = "http://127.0.0.1:4180"

[[sites.routes]]
[sites.routes.forwardAuth]
to = "http://127.0.0.1:4180/oauth2/auth"
denied = "errors"
copyHeaders = ["X-Auth-Request-User", "X-Auth-Request-Email"]
user = "X-Auth-Request-User"

[[sites.routes]]
proxy = "http://127.0.0.1:3000"

[[sites.errors]]
status = [401]
[[sites.errors.routes]]
redirect.to = "/oauth2/sign_in?rd={uri_escaped}"
redirect.status = 302
```

Run it with `--reverse-proxy --set-xauthrequest --trusted-proxy-ip=127.0.0.1/32`.

The reference has configs for [Authentik and Tinyauth](/docs/config#auth-servers) too. upstreamer's own tests run Authelia and oauth2-proxy for real, but not those two.

## Behind another proxy

If something in front of upstreamer ends TLS and speaks plain HTTP to it, as cloudflared does, tell the auth server that the visitor uses HTTPS. Authelia refuses every request otherwise:

```toml
[[sites.routes]]
[sites.routes.forwardAuth]
to = "http://127.0.0.1:9091/api/authz/forward-auth"
headers = { X-Forwarded-Proto = "https" }
```

## When the auth server is down

Nobody gets in. The client gets a 502, or a 504 when no answer comes within 10 seconds. `timeout` changes that time. No setting lets requests pass without an answer.

An [error route](/docs/errors) can answer with a page of its own. Do not let it ask your app for that page: error routes run without the check.

## With a cache

Each request is checked, even when its answer comes from [the cache](/docs/caching). Visitors for whom the auth server says different things in `copyHeaders` never get the same copy. If your app tells them apart by anything else, it has to say so with `Vary` or `Cache-Control: private`.

The reference has [every key](/docs/config#forward-auth).
