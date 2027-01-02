---
title: How it works
summary: One thread per core, a config compiled before the first request, and nothing you did not ask for.
---

## The config becomes a plan

upstreamer compiles your config once, when it starts or reloads. Hosts become a sorted table. Path patterns, regexes, and templates are parsed, and every origin gets a number. `upstreamer check` runs the same compiler, so a config that passes the check is one the server accepts. The [playground](/playground) runs it too, in your browser.

A request never pays for a feature you left out. A config without a rate limit has no rate limit step to skip, and a site with one origin has no balancer.

## One thread per core

Each CPU core runs one thread with its own listening socket, its own connections to your origins, and its own buffers. The kernel spreads new connections over the threads, and a thread that got too many passes new ones on before it starts on them. From then on, a connection stays on its thread until it closes. The threads share little more than the plan, which never changes, so one thread rarely waits for another.

This has a visible consequence. `leastRequests` and `p2c` count the requests in flight on their own thread, not on the whole server. Rate limits and the [response cache](/docs/caching) are the exceptions. A limit is exact over all threads, and what one thread stored answers requests on every other.

When more visitors come than a thread can serve, it finishes the connections it has before it takes new ones. The new ones wait their turn, so a flood does not fill the memory.

## One path for every protocol

HTTP/1.1, HTTP/2, and HTTP/3 each fill in the same request and then run the same code. A route therefore behaves the same whichever protocol the browser picked.

## Bodies pass through

upstreamer does not collect a request or a response before it sends it on. A cached step keeps a copy as the response goes by. A file on a plain connection goes from the disk to the socket inside the kernel. This also explains the retry rule. A body that was not kept cannot be sent twice, so a request whose body has started is never retried.

A [forward](/docs/forwards) goes further. On Linux, a large transfer moves from one connection to the other inside the kernel, and upstreamer never sees the bytes.

## A reload is a new plan

A reload compiles the new config beside the old one. If that fails, nothing changes. If it succeeds, every thread takes the new plan for its next request, and requests in flight finish under the old one.

An [upgrade](/docs/upgrades) works the same way one level up. The new program starts beside the old one and takes its listening sockets once it is ready.

## Read more

The repository has [the architecture document](https://github.com/GustavoWidman/upstreamer/blob/stable/docs/architecture.md) for people who want to change the code. [The benchmarks](/docs/benchmarks) show what this design buys.
