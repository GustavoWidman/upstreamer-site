---
title: Coming from nginx
summary: The directives you know, and what to write instead.
---

One difference explains most of the others. nginx picks one `location` by a set of priorities. upstreamer runs your steps from top to bottom, and the first one that answers wins. Put the specific steps first.

## A server block

```nginx
server {
    listen 443 ssl http2;
    server_name app.example.com;
    ssl_certificate     /etc/ssl/app/fullchain.pem;
    ssl_certificate_key /etc/ssl/app/key.pem;

    location /assets/ {
        root /srv/app;
        expires 1y;
    }
    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
    }
}
server {
    listen 80;
    server_name app.example.com;
    return 301 https://$host$request_uri;
}
```

becomes

```toml
version = 1

[[sites]]
name = "app"
hosts = ["app.example.com"]
tls = { cert = "/etc/ssl/app/fullchain.pem", key = "/etc/ssl/app/key.pem" }

[[sites.routes]]
when.path = "/assets/*"
routes = [
  { headers.Cache-Control = "public, max-age=31536000" },
  { files.root = "/srv/app" },
]

[[sites.routes]]
proxy = "http://127.0.0.1:3000"
```

The redirect, the forwarded headers, and the WebSocket upgrade are defaults.

## Directive by directive

| nginx | upstreamer |
|---|---|
| `server_name` | `hosts` |
| `location /api/` | `when.path = "/api/*"` |
| `location = /health` | `when.path = "/health"` |
| `location ~ ^/u/(\d+)$` | `when.pathRegex = '^/u/(\d+)$'`, with the group as `{re.1}` |
| `proxy_pass http://app;` | `proxy = "http://…"` |
| `proxy_pass http://app/;` under `/api/` | `stripPrefix = "/api"`, then `proxy` |
| `grpc_pass grpc://app;` | [`proxy = { to = "http://…", http2 = true }`](/docs/grpc) |
| `stream { server { … } }` | [`[[forwards]]`](/docs/forwards) |
| `upstream` with several `server` | `proxy.to = ["…", "…"]` |
| `least_conn`, `ip_hash` | `proxy.balance = "leastRequests"`, `proxy.balance.hash = "{remote_host}"` |
| `max_fails`, `fail_timeout` | `proxy.health.passive = { maxFails, cooldown }` |
| `proxy_next_upstream` | `proxy.retries`, `proxy.failStatuses` |
| `proxy_cache` | [`proxy.cache = true`](/docs/caching) |
| `proxy_cache_path … max_size=10g` | [`cache.path = "…"`](/docs/caching#keep-it-on-disk), `cache.size = "10GiB"`. Without a path, the cache is in memory |
| `proxy_cache_valid 200 1m` | `proxy.cache.ttl = { "200" = "1m" }` |
| `proxy_cache_use_stale updating` | `proxy.cache.staleWhileRevalidate = "10m"` |
| `proxy_cache_use_stale error timeout http_502` | `proxy.cache.staleIfError = "24h"` |
| `proxy_cache_lock on` | always on |
| `slice 1m` | [`proxy.cache.slice = "1MiB"`](/docs/caching#store-large-files-in-slices) |
| `proxy_cache_purge` | [`upstreamer purge`](/docs/caching#remove-a-page), a command. No request can purge |
| `auth_request` | [`forwardAuth`](/docs/forward-auth) |
| `auth_basic`, `auth_basic_user_file` | [`basicAuth.usersFile`](/docs/basic-auth), with bcrypt or argon2id hashes |
| `limit_req` | `limit = { rate = "10/s", burst = 20 }` |
| `client_max_body_size 10m` | `maxBody = "10MiB"`. Unlike nginx, which stops at 1 MB, upstreamer has [no limit](/docs/body-limits) until you set one |
| `try_files $uri /index.html` | `tryFiles = { root, paths = ["{path}", "/index.html"] }` |
| `gzip on` | `encode = ["zstd", "gzip"]` |
| `gzip_comp_level 6` | `encode = ["zstd", { gzip = 6 }]`. The default is 1, as in nginx |
| `gzip_static on` | `files.precompressed = ["gzip"]` |
| `add_header … always` | `headers = { … }` |
| `error_page 502 /502.html` | [`errors`](/docs/errors) |
| `set_real_ip_from`, `real_ip_header` | [`trustedProxies`](/docs/behind-a-cdn) |
| `return 301 …` | `redirect = { to = "…", status = 301 }` |
| `access_log` | `accessLog`, always JSON |
| `nginx -t` | `upstreamer check` |
| `nginx -s reload` | `upstreamer reload` or `systemctl reload upstreamer` |

## What has no counterpart

upstreamer does not talk FastCGI or uWSGI, or load modules. If you need one of these, keep nginx for it, behind upstreamer or beside it.
