---
title: Find origins in Kubernetes
summary: Send requests straight to the ready pods of a Service.
---

```toml
[[sites.routes]]
proxy.to.kubernetes = { namespace = "shop", service = "web", port = "http" }
proxy.balance = "p2c"
```

upstreamer watches the Service's endpoints and sends requests to its ready pods by their own addresses. When pods come and go, the pool follows, with no reload.

`port` is a port of the Service's EndpointSlices, by name or by number.

## Several Services as one

A label selector merges the endpoints of every Service it matches:

```toml
[[sites.routes]]
[sites.routes.proxy.to.kubernetes]
namespace = "shop"
selector = "app=shop"
port = 8080
```

## Credentials

In a cluster, upstreamer uses the service account of its pod. Outside one, it reads the kubeconfig that `KUBECONFIG` names, with a bearer token or a client certificate in it. `exec` and OIDC plugins do not work.

It needs `get`, `list`, and `watch` on `endpointslices` in each namespace you name, and nothing else. [This manifest](https://github.com/GustavoWidman/upstreamer/blob/stable/docs/kubernetes-rbac.yaml) grants exactly that.

## When the API server is away

The last known pods keep serving. A pool that has not heard from the API server yet answers 503.

upstreamer is not an ingress controller. It does not read Ingress or Gateway resources.
