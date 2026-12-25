---
title: Behind Cloudflare or a load balancer
summary: Tell upstreamer who may say where a request came from.
---

Behind a CDN, every connection comes from the CDN. Without help, your access log shows only the CDN, and one rate limit covers all your visitors.

Name the proxies you trust, and the header they put the client's address in:

```toml
trustedProxies = { from = ["cloudflare"], header = "CF-Connecting-IP" }
```

`cloudflare` stands for the address ranges Cloudflare publishes. For any other proxy, write its ranges:

```toml
trustedProxies = { from = ["10.0.0.0/8"], header = "X-Forwarded-For" }
```

The client's address is then the real one everywhere: in `{remote_host}`, in rate limits, in the access log, and in what your app receives. When anyone else sends the header, upstreamer ignores it.

`header` is `CF-Connecting-IP`, `X-Real-IP`, or `X-Forwarded-For`. From a chain in `X-Forwarded-For`, upstreamer takes the rightmost address that is not a trusted proxy, because a client can write anything to the left of it.

## Certificates behind Cloudflare

With Cloudflare's proxy on, keep the default `http-01` challenge. `tls-alpn-01` cannot work, because the TLS connection ends at Cloudflare.

## Close the other way in

`trustedProxies` decides whom upstreamer believes. It does not block anyone. If only Cloudflare should reach your server, allow only its ranges in the firewall.
