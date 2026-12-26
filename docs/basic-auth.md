---
title: Ask for a password
summary: Names and passwords that upstreamer checks itself, with no auth server.
---

A `basicAuth` step lets a request go on when it has the name and the password of one of your users. A browser asks for them in a window of its own.

```toml
[[sites]]
name = "app"
hosts = ["app.example.com"]
tls.acme.email = "you@example.com"

[[sites.routes]]
name = "guesses"
limit = { rate = "10/s", burst = 100 }

[[sites.routes]]
name = "login"
basicAuth.users = { alice = "$2y$12$9a.NIPFGngZW394y7eMGtuWHFMbnEUcW6G8hXEjZHjoBR1IqrVTai" }

[[sites.routes]]
name = "app"
proxy = "http://127.0.0.1:3000"
```

The password of alice is `wonderland` here. Your app gets the request without the password.

For a login page, single sign-on, or a second factor, [ask an auth server](/docs/forward-auth) instead.

## Make a password

```sh
htpasswd -nBC 12 alice
```

It asks for the password and prints `alice:` and the hash. `htpasswd` is on every Mac, in `apache2-utils` on Debian and Ubuntu, and in `httpd-tools` on Fedora. Keep `-B`, because upstreamer takes bcrypt and argon2id hashes only.

## Keep the hashes in a file

```toml
[[sites.routes]]
basicAuth.usersFile = "/etc/upstreamer/users"

[[sites.routes]]
proxy = "http://127.0.0.1:3000"
```

The file has one `name:hash` line for each user, as `htpasswd` writes it. [The service](/docs/service) has a user of its own, which must be able to read it. A group does that, and keeps the file from everyone else on the machine:

```sh
sudo groupadd --system upstreamer-users
sudo install -m 640 -g upstreamer-users /dev/null /etc/upstreamer/users
sudo htpasswd -BC 12 /etc/upstreamer/users alice
```

Then `sudo systemctl edit upstreamer`, with these two lines, and restart it once:

```ini
[Service]
SupplementaryGroups=upstreamer-users
```

On NixOS, name the path of a secret here. Hashes in `users` would end up in the store, where everyone on the machine can read them.

## Add and remove users

Change the file or `users`, then reload:

```sh
sudo htpasswd -BC 12 /etc/upstreamer/users bob
sudo htpasswd -D /etc/upstreamer/users alice
sudo systemctl reload upstreamer
```

From then on alice gets a 401, on open connections too. A WebSocket she has open stays until it closes.

**A reload that fails changes nothing.** One wrong line in the file, and the users from before stay. The command says that it failed, and [the log](/docs/service) has the line.

## Tell the app who it is

```toml
[[sites.routes]]
[sites.routes.basicAuth]
usersFile = "/etc/upstreamer/users"
userHeader = "Remote-User"
```

No client can send this header itself. upstreamer removes it from every request, on every site, before the first step.

**Your app must not be reachable around upstreamer.** Whoever can connect to it directly can claim to be anyone.

[The access log](/docs/observe) has the name in `user`.

## Guard one part

The step guards what comes after it. To guard only one part, give it a `when` with the directory and what is in it, because `/admin/*` does not match `/admin`:

```toml
[[sites.routes]]
when.path = ["/admin", "/admin/*"]
basicAuth.usersFile = "/etc/upstreamer/users"

[[sites.routes]]
requestHeaders.Authorization = false

[[sites.routes]]
proxy = "http://127.0.0.1:3000"
```

The second step is for the open part. A browser that has logged in may send the password to the rest of the host too, and your app would get it. Leave the step out if your app reads `Authorization` itself.

## Passwords and guessing

Someone who tries passwords one by one is slowed down only by [the `limit` step](/docs/rate-limits) before the login, and 10 a second are still many in a day. Take passwords from a generator.

Hashing is slow on purpose. It has threads of its own, so other requests do not wait for it, and upstreamer remembers a login that was right. A restart forgets them, and each user's next request is hashed again.

Use it with HTTPS only. Over plain HTTP, everyone on the way can read the password.

The reference has [every key](/docs/config#basic-auth).
