---
title: HTTPS and certificates
summary: Let upstreamer get certificates, or bring your own.
---

A site with `tls` serves HTTPS, HTTP/2, and HTTP/3. Plain HTTP requests for its names are redirected, and browsers are told to use HTTPS for the next year.

## Let upstreamer get the certificate

```toml
tls.acme.email = "you@example.com"
```

Before you start it, make sure that:

- every name in `hosts` resolves to this server, and
- port 80 is reachable from the internet.

upstreamer asks Let's Encrypt for one certificate that covers all the site's `hosts`, and renews it when two thirds of its lifetime are over. Until the first certificate arrives, visitors get a self-signed one. The other sites are not affected.

The keys and certificates are kept in `/var/lib/upstreamer`. To keep them somewhere else:

```toml
acme.stateDirectory = "/srv/upstreamer"
```

### If port 80 is closed

```toml
tls.acme = { email = "you@example.com", challenge = "tls-alpn-01" }
```

The check then happens on port 443. This does not work behind a CDN that terminates TLS, such as Cloudflare with its proxy on.

### Try it without using up your quota

Let's Encrypt limits how many certificates you can ask for. Its staging server has generous limits, and browsers do not trust its certificates:

```toml
tls.acme = { email = "you@example.com", directory = "https://acme-staging-v02.api.letsencrypt.org/directory" }
```

## Bring your own files

```toml
tls = { cert = "/etc/ssl/app/fullchain.pem", key = "/etc/ssl/app/key.pem" }
```

Use this for a wildcard certificate, or with a tool such as certbot or lego. After the tool renews the files, reload upstreamer.

A missing or broken file does not stop upstreamer. The site keeps the certificate it had, or gets a self-signed one.

## Change the defaults

| you want | write |
|---|---|
| plain HTTP answered with a 404, not a redirect | `tls.redirectHttp = false` |
| no HTTP/3 for this site | `tls.http3 = false` |
| the HTTPS-only promise for subdomains too | `tls.hsts = { includeSubDomains = true }` |
| no HTTPS-only promise | `tls.hsts = false` |

HTTP/3 needs UDP port 443 open in the firewall. Without it, browsers use HTTP/2.
