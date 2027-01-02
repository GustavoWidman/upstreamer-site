//! The map of a config: what the page draws. Structure and text come from the config as it was
//! read, facts the compiler decides (defaults, pools, derived sites) from the plan.

use super::named::{self, site_id};
use super::positions::Positions;
use super::sources::Includes;
use crate::config::{self, Action, BalanceSpec, Format, Matcher, Member, Members, OneOrMany};
use crate::config::{PortRef, ProxySpec, auth, cache::CacheSpec};
use crate::msg::Status;
use crate::plan::load::Compiled;
use crate::plan::{self, BalancePlan, KubePort, KubeSelect, ListenerKind, MembersPlan, Plan};
use crate::plan::{SourceSpec, Target, Terminal};
use crate::play::json;
use crate::play::tape::lossy;
use serde_json::{Map, Value};
use std::collections::{BTreeMap, HashMap};
use std::path::Path;
use std::rc::Rc;
use std::time::Duration;

/// A document steps are written in.
struct File {
    /// `None` for the config itself.
    name: Option<String>,
    positions: Positions,
}

/// Where a step or a list of steps is: its id, its pointer in its own file, and the file.
#[derive(Clone)]
struct Place {
    id: String,
    pointer: String,
    file: Rc<File>,
}

impl Place {
    fn at(&self, child: impl std::fmt::Display) -> Place {
        Place {
            id: format!("{}/{child}", self.id),
            pointer: format!("{}/{child}", self.pointer),
            file: self.file.clone(),
        }
    }
}

struct Mapper<'a> {
    /// The plan of [`named::plan`].
    plan: &'a Plan,
    steps: HashMap<&'a str, &'a plan::Step>,
    includes: &'a Includes,
    /// Error routes of the fragments the site includes, which the compiler appends to its own.
    fragment_errors: Vec<Value>,
    limits: Vec<Value>,
    /// Per pool and origin: the steps that send requests to it.
    pool_steps: BTreeMap<u16, Vec<String>>,
    origin_steps: BTreeMap<u16, Vec<String>>,
    /// The steps that answer from the response cache.
    cached_steps: Vec<String>,
    /// The hash template of each hashing pool, as written.
    hash_keys: BTreeMap<u16, String>,
}

fn check_of(compiled: Option<&plan::Step>) -> Option<&plan::Check> {
    match compiled.map(|step| &step.action) {
        Some(plan::Action::Auth(auth)) => Some(&auth.check),
        _ => None,
    }
}

/// The map of a config that compiles; `plan` is its named plan.
pub(crate) fn map(
    checked: &Compiled,
    plan: &Plan,
    text: &str,
    format: Format,
    includes: &Includes,
) -> Value {
    let config = &checked.config;
    let file = Rc::new(File {
        name: None,
        positions: Positions::of(text, format),
    });
    let mut mapper = Mapper {
        plan,
        steps: named::steps(plan),
        includes,
        fragment_errors: Vec::new(),
        limits: Vec::new(),
        pool_steps: BTreeMap::new(),
        origin_steps: BTreeMap::new(),
        cached_steps: Vec::new(),
        hash_keys: BTreeMap::new(),
    };
    let mut sites: Vec<Value> = Vec::new();
    for (i, site) in config.sites.iter().enumerate() {
        let id = site_id(plan, i);
        let place = Place {
            pointer: id.clone(),
            id,
            file: file.clone(),
        };
        sites.push(mapper.site(config, site, i, &place));
    }
    for i in config.sites.len()..plan.sites.len() {
        sites.push(derived(plan, i));
    }
    let server = &plan.server;
    json!({
        "listeners": listeners(plan),
        "sites": sites,
        "pools": mapper.pools(),
        "origins": mapper.origins(),
        "limits": mapper.limits,
        "cache": plan.cache.as_ref().map(|store| json!({
            "size": store.size,
            "disk": store.disk.as_ref().map(|disk| json!({
                "path": disk.path.to_string_lossy(), "memory": disk.memory,
            })),
            "steps": mapper.cached_steps,
        })),
        "metrics": plan.metrics,
        "trustedProxies": config.trusted_proxies.as_ref().map(|trust| json!({
            "from": &trust.from, "header": &trust.header,
        })),
        "server": {
            "workers": plan.workers,
            "maxHeadBytes": server.max_head_bytes,
            "maxHeaderFields": server.max_header_fields,
            "maxStreams": server.max_streams,
            "maxBody": server.max_body,
            "headerTimeoutMs": ms(server.header_timeout),
            "keepAliveMs": ms(server.keep_alive),
            "shutdownMs": ms(server.shutdown),
        },
    })
}

pub(crate) fn listener_id(index: usize) -> String {
    format!("listener/{index}")
}

pub(crate) fn pool_id(id: plan::PoolId) -> String {
    format!("pool/{}", id.0)
}

pub(crate) fn origin_id(id: plan::OriginId) -> String {
    format!("origin/{}", id.0)
}

pub(crate) fn kind_name(kind: ListenerKind) -> &'static str {
    plan::compile::kind_name(kind)
}

fn listeners(plan: &Plan) -> Vec<Value> {
    plan.listeners
        .iter()
        .enumerate()
        .map(|(i, listener)| {
            let mut sites: Vec<(plan::SiteId, Vec<String>)> = Vec::new();
            for (pattern, site) in plan::host::entries(&listener.hosts) {
                match sites.iter_mut().find(|(id, _)| *id == site) {
                    Some((_, hosts)) => hosts.push(pattern.to_string()),
                    None => sites.push((site, vec![pattern.to_string()])),
                }
            }
            sites.sort_by_key(|(id, _)| id.0);
            let sites: Vec<Value> = sites
                .into_iter()
                .map(|(id, hosts)| json!({ "site": site_id(plan, id.0.into()), "hosts": hosts }))
                .collect();
            json!({
                "id": listener_id(i),
                "address": listener.key.addr.to_string(),
                "port": listener.key.addr.port(),
                "kind": kind_name(listener.key.kind),
                "sites": sites,
            })
        })
        .collect()
}

/// The ids of the listeners a site is on.
fn listeners_of(plan: &Plan, site: usize) -> Vec<String> {
    let on = |listener: &plan::ListenerSpec| {
        plan::host::entries(&listener.hosts)
            .iter()
            .any(|(_, id)| usize::from(id.0) == site)
    };
    let all = plan.listeners.iter().enumerate();
    all.filter(|(_, listener)| on(listener))
        .map(|(i, _)| listener_id(i))
        .collect()
}

/// A site the compiler added: the redirect to https, or the tokens of ACME's HTTP-01.
fn derived(plan: &Plan, index: usize) -> Value {
    let site = &plan.sites[index];
    let mut redirects = false;
    let steps: Vec<Value> =
        site.routes
            .steps
            .iter()
            .map(|step| {
                let (name, action) = match &step.action {
                    plan::Action::Answer(Terminal::Redirect { status, to }, _) => {
                        redirects = true;
                        let to = plan::template::spelled(to);
                        let label = format!("{} {to}", status.code());
                        let config = json!({ "to": to, "status": status.code() });
                        ("redirect_http", ("redirect", label, config))
                    }
                    plan::Action::Answer(Terminal::Error(status), _) => {
                        let label = status.code().to_string();
                        ("not_found", ("error", label, status.code().into()))
                    }
                    _ => {
                        let label = "the token of a validation in progress".to_owned();
                        ("acme_challenge", ("acmeChallenge", label, Value::Null))
                    }
                };
                let (kind, label, config) = action;
                let when = step.when.as_ref().map(
                    |_| json!({ "test": "path", "values": ["/.well-known/acme-challenge/*"] }),
                );
                json!({
                    "id": &step.name, "name": name, "pointer": null, "file": null, "lines": null,
                    "when": when, "never": false, "steps": [],
                    "action": { "kind": kind, "terminal": true, "label": label, "config": config },
                })
            })
            .collect();
    json!({
        "id": site_id(plan, index),
        "name": &*site.name,
        "derived": if redirects { "httpsRedirect" } else { "acmeTokens" },
        "pointer": null, "lines": null,
        "hosts": hosts_of(plan, index),
        "listeners": listeners_of(plan, index),
        "tls": { "kind": "none" },
        "headers": [], "accessLog": null, "steps": steps, "errors": [],
    })
}

fn hosts_of(plan: &Plan, site: usize) -> Vec<String> {
    let mut hosts: Vec<String> = Vec::new();
    for listener in plan.listeners.iter() {
        for (pattern, id) in plan::host::entries(&listener.hosts) {
            let pattern = pattern.to_string();
            if usize::from(id.0) == site && !hosts.contains(&pattern) {
                hosts.push(pattern);
            }
        }
    }
    hosts
}

impl Mapper<'_> {
    fn site(
        &mut self,
        config: &config::Config,
        site: &config::Site,
        index: usize,
        place: &Place,
    ) -> Value {
        let compiled = &self.plan.sites[index];
        let steps = self.list(&site.routes, &place.at("routes"));
        let mut errors = self.errors(&site.errors, place);
        errors.append(&mut self.fragment_errors);
        json!({
            "id": &place.id,
            "name": &site.name,
            "derived": null,
            "pointer": &place.pointer,
            "lines": place.file.positions.lines(&place.pointer),
            "hosts": &site.hosts,
            "listeners": listeners_of(self.plan, index),
            "tls": tls(config, site, compiled),
            "headers": edits(&site.headers),
            "accessLog": &site.access_log,
            "steps": steps,
            "errors": errors,
        })
    }

    fn errors(&mut self, routes: &[config::ErrorRoute], holder: &Place) -> Vec<Value> {
        let place = holder.at("errors");
        let mut out = Vec::new();
        for (i, route) in routes.iter().enumerate() {
            let place = place.at(i);
            let steps = self.list(&route.routes, &place.at("routes"));
            out.push(json!({
                "id": place.id,
                "pointer": &place.pointer,
                "file": &place.file.name,
                "lines": place.file.positions.lines(&place.pointer),
                // An empty list takes every status, as no list does.
                "statuses": route.status.clone().unwrap_or_default(),
                "steps": steps,
            }));
        }
        out
    }

    fn list(&mut self, steps: &[config::Step], place: &Place) -> Vec<Value> {
        let all = steps.iter().enumerate();
        all.map(|(i, step)| self.step(step, &place.at(i))).collect()
    }

    fn step(&mut self, step: &config::Step, place: &Place) -> Value {
        let compiled = self.steps.get(place.id.as_str()).copied();
        let nested = match &step.action {
            Action::Routes(steps) => self.list(steps, &place.at("routes")),
            Action::FirstOf(steps) => self.list(steps, &place.at("firstOf")),
            Action::Include(path) => self.include(path, place),
            _ => Vec::new(),
        };
        // An include that always holds is replaced by its steps, so it has no step of its own.
        let spliced = step.when.is_none() && matches!(step.action, Action::Include(_));
        json!({
            "id": &place.id,
            "name": &step.name,
            "pointer": &place.pointer,
            "file": &place.file.name,
            "lines": place.file.positions.lines(&place.pointer),
            "when": step.when.as_ref().map(matcher),
            "never": compiled.is_none() && !spliced,
            "action": self.action(&step.action, compiled, place),
            "steps": nested,
        })
    }

    fn include(&mut self, path: &Path, place: &Place) -> Vec<Value> {
        let format = Format::of(path);
        let Some(text) = self.includes.get(path) else {
            return Vec::new();
        };
        let Ok(parsed) = config::parse_fragment(format, text.as_bytes()) else {
            return Vec::new();
        };
        let place = Place {
            id: format!("{}/include", place.id),
            pointer: String::new(),
            file: Rc::new(File {
                name: Some(path.display().to_string()),
                positions: Positions::of(text, format),
            }),
        };
        let steps = self.list(&parsed.value.routes, &place.at("routes"));
        let mut errors = self.errors(&parsed.value.errors, &place);
        self.fragment_errors.append(&mut errors);
        steps
    }

    fn action(&mut self, action: &Action, compiled: Option<&plan::Step>, place: &Place) -> Value {
        let (kind, label, config) = match action {
            Action::Set(vars) => {
                let names: Vec<&str> = vars.keys().map(String::as_str).collect();
                ("set", names.join(", "), json!(vars))
            }
            Action::Rewrite(to) => ("rewrite", to.clone(), json!({ "to": to })),
            Action::StripPrefix(prefix) => {
                ("stripPrefix", prefix.clone(), json!({ "prefix": prefix }))
            }
            Action::TryFiles(probe) => (
                "tryFiles",
                probe.paths.join(", "),
                json!({ "root": &probe.root, "paths": &probe.paths }),
            ),
            Action::Headers(headers) => ("headers", names(headers), edits(headers).into()),
            Action::RequestHeaders(headers) => {
                ("requestHeaders", names(headers), edits(headers).into())
            }
            Action::Encode(encodings) => {
                let encodings: Vec<&str> = encodings.iter().map(|coding| encoding(coding.name)).collect();
                ("encode", encodings.join(", "), json!(encodings))
            }
            Action::Routes(steps) => ("routes", count(steps.len(), "step"), Value::Null),
            Action::FirstOf(steps) => {
                let label = format!("the first of {}", count(steps.len(), "step"));
                ("firstOf", label, Value::Null)
            }
            Action::Include(path) => (
                "include",
                path.display().to_string(),
                json!({ "path": path }),
            ),
            Action::Limit(limit) => return self.limit(limit, compiled, place),
            Action::MaxBody(max) => {
                let bytes = max.0.map(|size| size.0);
                let label = bytes.map_or_else(|| "no limit".to_owned(), size);
                return json!({
                    "kind": "maxBody", "terminal": false, "label": label, "config": bytes,
                    "bytes": bytes,
                });
            }
            Action::ForwardAuth(auth) => return self.forward_auth(auth, compiled, place),
            Action::BasicAuth(auth) => return self.basic_auth(auth, compiled),
            Action::Proxy(proxy) => return self.proxy(proxy, compiled, place),
            Action::Files(files) => {
                let precompressed: Vec<&str> =
                    files.precompressed.iter().copied().map(encoding).collect();
                let index = match &files.index {
                    None => vec!["index.html".to_owned()],
                    Some(names) => names.clone(),
                };
                let config = json!({
                    "root": &files.root, "precompressed": precompressed,
                    "etagSidecar": &files.etag_sidecar, "index": index,
                });
                ("files", files.root.clone(), config)
            }
            Action::Respond(respond) => {
                let config = json!({ "status": respond.status, "body": &respond.body });
                let status = respond.status.map(|s| s.to_string());
                let parts = [status, respond.body.clone()];
                let label = parts.into_iter().flatten().collect::<Vec<_>>().join(" ");
                ("respond", label, config)
            }
            Action::Redirect(redirect) => (
                "redirect",
                format!("{} {}", redirect.status, redirect.to),
                json!({ "to": &redirect.to, "status": redirect.status }),
            ),
            Action::Error(status) => ("error", status.to_string(), json!(status)),
            Action::Metrics(_) => ("metrics", "Prometheus metrics".to_owned(), Value::Null),
        };
        let terminal = matches!(
            action,
            Action::Files(_)
                | Action::Respond(_)
                | Action::Redirect(_)
                | Action::Error(_)
                | Action::Metrics(_)
        );
        json!({ "kind": kind, "terminal": terminal, "label": label, "config": config })
    }

    fn limit(
        &mut self,
        spec: &config::LimitSpec,
        compiled: Option<&plan::Step>,
        place: &Place,
    ) -> Value {
        let unit = match spec.rate.per.as_secs() {
            1 => "s",
            60 => "m",
            _ => "h",
        };
        let rate = format!("{}/{unit}", spec.rate.count);
        let mut facts = json!({ "rate": &rate });
        let mut label = rate;
        let mut limit = Value::Null;
        if let Some(plan::Action::Limit(compiled)) = compiled.map(|step| &step.action) {
            let table = &self.plan.limits[usize::from(compiled.table.0)];
            let burst = compiled.tolerance / compiled.interval;
            label.push_str(&format!(", burst {burst}, by {}", table.key));
            facts["burst"] = burst.into();
            facts["key"] = (*table.key).into();
            // Every request shares the one bucket of a constant key.
            facts["shared"] = matches!(compiled.key, plan::KeyPlan::Const(_)).into();
            facts["keys"] = table.slots.into();
            facts["bytes"] = (u64::from(table.slots) * 8).into();
            let id = format!("limit/{}", self.limits.len());
            let mut entry = facts.clone();
            entry["id"] = id.clone().into();
            entry["step"] = place.id.clone().into();
            self.limits.push(entry);
            limit = id.into();
        }
        json!({
            "kind": "limit", "terminal": false, "label": label, "config": facts, "limit": limit,
        })
    }

    fn forward_auth(
        &mut self,
        spec: &auth::ForwardAuthSpec,
        compiled: Option<&plan::Step>,
        place: &Place,
    ) -> Value {
        let (mut origin, mut config) = (None, Value::Null);
        if let Some(plan::Check::Forward(auth)) = check_of(compiled) {
            if let Target::Origin(id) = auth.proxy.to {
                self.origin_steps
                    .entry(id.0)
                    .or_default()
                    .push(place.id.clone());
                origin = Some(origin_id(id));
            }
            let copies = spec.copy_headers.0.iter();
            let copies: Vec<Value> = copies
                .map(|copy| json!({ "name": &copy.to, "from": &copy.from }))
                .collect();
            config = json!({
                "to": &spec.to,
                "copies": copies,
                "user": &spec.user,
                "timeoutMs": ms(auth.proxy.dial_timeout),
                "denied": if auth.errors { "errors" } else { "pass" },
                "headers": edits(&spec.headers),
            });
        }
        json!({
            "kind": "forwardAuth", "terminal": false, "label": &spec.to,
            "config": config, "origin": origin,
        })
    }

    /// Names of users, and never their hashes.
    fn basic_auth(&self, spec: &auth::BasicAuthSpec, compiled: Option<&plan::Step>) -> Value {
        let path = spec.users_file.as_deref();
        let read = path.is_none_or(|path| self.includes.get(path).is_some());
        let (mut label, mut config) = (String::new(), Value::Null);
        if let Some(plan::Check::Basic(auth)) = check_of(compiled) {
            let names: Vec<&str> = auth.users.iter().map(|user| &*user.name).collect();
            label = path.map_or_else(|| names.join(", "), |path| path.display().to_string());
            config = json!({
                "users": read.then_some(names),
                "usersFile": path,
                "challenge": lossy(&auth.challenge),
                "userHeader": &spec.user_header,
                "forwardAuthorization": spec.forward_authorization,
            });
        }
        json!({ "kind": "basicAuth", "terminal": false, "label": label, "config": config })
    }

    fn proxy(&mut self, spec: &ProxySpec, compiled: Option<&plan::Step>, place: &Place) -> Value {
        let (mut pool, mut origin) = (None, None);
        let mut config = Value::Null;
        let compiled = match compiled.map(|step| &step.action) {
            Some(plan::Action::Answer(Terminal::Proxy(proxy), _)) => Some((proxy, None)),
            Some(plan::Action::Answer(Terminal::Cached(cached), _)) => {
                Some((&cached.proxy, Some(&cached.cache)))
            }
            _ => None,
        };
        if let Some((proxy, cache)) = compiled {
            match proxy.to {
                Target::Pool(id) => {
                    self.pool_steps
                        .entry(id.0)
                        .or_default()
                        .push(place.id.clone());
                    pool = Some(pool_id(id));
                    if let ProxySpec::Full(full) = spec
                        && let Some(BalanceSpec::Hash(key)) = &full.balance
                    {
                        self.hash_keys.insert(id.0, key.clone());
                    }
                }
                Target::Origin(id) => {
                    self.origin_steps
                        .entry(id.0)
                        .or_default()
                        .push(place.id.clone());
                    origin = Some(origin_id(id));
                }
            }
            if cache.is_some() {
                self.cached_steps.push(place.id.clone());
            }
            let headers = match spec {
                ProxySpec::To(_) => Vec::new(),
                ProxySpec::Full(full) => edits(&full.headers),
            };
            config = json!({
                "headers": headers,
                "dialTimeoutMs": ms(proxy.dial_timeout),
                "responseHeaderTimeoutMs": proxy.response_header_timeout.map(ms),
                "tunnelIdleMs": proxy.tunnel_idle.map(ms),
                "earlyHints": proxy.early_hints,
                "clientAddressHeaders": match spec {
                    ProxySpec::To(_) => true,
                    ProxySpec::Full(full) => full.client_address_headers,
                },
                "cache": cache.map(|cache| cache_facts(cache, spec)),
            });
        }
        json!({
            "kind": "proxy", "terminal": true, "label": target(spec),
            "config": config, "pool": pool, "origin": origin,
        })
    }

    fn pools(&self) -> Vec<Value> {
        let all = self.plan.pools.iter().enumerate();
        all.map(|(i, pool)| {
            let i = i as u16;
            let mut source = Value::Null;
            let mut members = Vec::new();
            match &pool.members {
                MembersPlan::Static(origins) => {
                    for (id, weight) in origins {
                        members.push(json!({ "origin": origin_id(*id), "weight": weight }));
                    }
                }
                MembersPlan::Discovered(id) => {
                    source = discovery(&self.plan.sources[usize::from(id.0)]);
                }
            }
            json!({
                "id": pool_id(plan::PoolId(i)),
                "policy": policy(&pool.balance),
                "key": self.hash_keys.get(&i),
                "members": members,
                "source": source,
                "retries": pool.retries,
                "failStatuses": statuses(&pool.fail_statuses),
                "passive": pool.passive.as_ref().map(|passive| json!({
                    "maxFails": passive.max_fails, "cooldownMs": u64::from(passive.cooldown) * 1000,
                })),
                "steps": self.pool_steps.get(&i),
            })
        })
        .collect()
    }

    fn origins(&self) -> Vec<Value> {
        let all = self.plan.origins.iter().enumerate();
        all.map(|(i, origin)| {
            let id = plan::OriginId(i as u16);
            let pools = self.plan.pools.iter().enumerate();
            let pools: Vec<String> = pools
                .filter(|(_, pool)| match &pool.members {
                    MembersPlan::Static(members) => members.iter().any(|(m, _)| *m == id),
                    MembersPlan::Discovered(_) => false,
                })
                .map(|(i, _)| pool_id(plan::PoolId(i as u16)))
                .collect();
            json!({
                "id": origin_id(id),
                "url": url(origin),
                "host": &*origin.host,
                "port": origin.port,
                "tls": origin.tls.as_ref().map(|tls| json!({
                    "serverName": &tls.server_name, "verify": tls.verify,
                })),
                "idleMs": ms(origin.idle),
                "probe": origin.probe.as_ref().map(probe),
                "pools": pools,
                "steps": self.origin_steps.get(&id.0).cloned().unwrap_or_default(),
            })
        })
        .collect()
    }
}

/// What a step's `cache` says, times in seconds.
fn cache_facts(cache: &plan::CachePlan, spec: &ProxySpec) -> Value {
    let by = match spec {
        ProxySpec::Full(full) => match &full.cache {
            Some(CacheSpec::On(settings)) => settings.by.clone(),
            _ => Vec::new(),
        },
        _ => Vec::new(),
    };
    let ttl: Map<String, Value> = cache
        .ttl
        .iter()
        .map(|(status, seconds)| (status.to_string(), (*seconds).into()))
        .collect();
    json!({
        "ttl": ttl,
        "staleWhileRevalidate": cache.stale_while_revalidate,
        "staleIfError": cache.stale_if_error,
        "by": by,
        "maxObject": cache.max_object,
        "slice": cache.slice,
        "statusHeader": cache.status_header,
    })
}

/// `http://host:port`, with an IPv6 host in brackets.
pub(crate) fn url(origin: &plan::OriginSpec) -> String {
    let scheme = match origin.tls {
        Some(_) => "https",
        None => "http",
    };
    match origin.host.contains(':') && !origin.host.starts_with('[') {
        true => format!("{scheme}://[{}]:{}", origin.host, origin.port),
        false => format!("{scheme}://{}:{}", origin.host, origin.port),
    }
}

pub(crate) fn policy(balance: &BalancePlan) -> &'static str {
    match balance {
        BalancePlan::RoundRobin => "roundRobin",
        BalancePlan::LeastRequests => "leastRequests",
        BalancePlan::P2c => "p2c",
        BalancePlan::Hash(_) => "hash",
    }
}

/// A discovery source: where its origins will come from once the program runs.
pub(crate) fn discovery(source: &SourceSpec) -> Value {
    let SourceSpec::Kubernetes(kube) = source;
    let watch = &*kube.watch;
    let (service, selector) = match &watch.select {
        KubeSelect::Service(name) => (Some(name), None),
        KubeSelect::Labels(selector) => (None, Some(selector)),
    };
    json!({
        "kind": "kubernetes",
        "label": &*kube.label,
        "namespace": &*watch.namespace,
        "service": service,
        "selector": selector,
        "port": match &watch.port {
            KubePort::Number(port) => json!(port),
            KubePort::Name(name) => json!(name),
        },
        "tls": kube.https.then(|| json!({
            "serverName": &kube.server_name, "verify": kube.verify,
        })),
        "probe": kube.probe.as_ref().map(probe),
    })
}

fn probe(probe: &plan::ProbePlan) -> Value {
    // `GET <path> HTTP/1.1`, then `Host: <host>`.
    let request = String::from_utf8_lossy(&probe.request);
    let mut lines = request.lines();
    let path = lines.next().and_then(|line| line.split(' ').nth(1));
    let host = lines.find_map(|line| {
        let (name, value) = line.split_once(':')?;
        name.eq_ignore_ascii_case("host").then(|| value.trim())
    });
    json!({
        "path": path,
        "host": host,
        "intervalMs": ms(probe.interval),
        "timeoutMs": ms(probe.timeout),
        "expect": statuses(&probe.expect),
        "healthyAfter": probe.healthy_after,
        "unhealthyAfter": probe.unhealthy_after,
    })
}

/// A set of statuses as inclusive ranges.
fn statuses(set: &plan::StatusSet) -> Vec<[u16; 2]> {
    let mut ranges: Vec<[u16; 2]> = Vec::new();
    for code in 100..600 {
        if !Status::new(code).is_some_and(|status| set.contains(status)) {
            continue;
        }
        match ranges.last_mut() {
            Some([_, last]) if *last + 1 == code => *last = code,
            _ => ranges.push([code, code]),
        }
    }
    ranges
}

fn tls(config: &config::Config, site: &config::Site, compiled: &plan::SitePlan) -> Value {
    let Some(tls) = &site.tls else {
        return json!({ "kind": "none" });
    };
    let mut out = json!({
        "http3": !compiled.alt_svc.is_empty(),
        "hsts": compiled.hsts.as_deref().map(String::from_utf8_lossy),
        // Only the default http addresses redirect: a site with its own has none of them.
        "redirectHttp": tls.redirect_http && site.listen.is_none() && !config.listen.http.is_empty(),
    });
    match &tls.acme {
        Some(acme) => {
            let challenge = acme.challenge.unwrap_or(config::acme::Challenge::Http01);
            out["kind"] = "acme".into();
            out["email"] = acme.email.clone().into();
            out["directory"] = acme.directory.clone().into();
            out["challenge"] = match challenge {
                config::acme::Challenge::Http01 => "http-01",
                config::acme::Challenge::TlsAlpn01 => "tls-alpn-01",
            }
            .into();
        }
        None => {
            out["kind"] = "files".into();
            out["cert"] = json!(&tls.cert);
            out["key"] = json!(&tls.key);
        }
    }
    out
}

/// Where a proxy step sends requests, in a few words.
fn target(spec: &ProxySpec) -> String {
    let members = match spec {
        ProxySpec::To(url) => return url.clone(),
        ProxySpec::Full(full) => &full.to,
    };
    match members {
        Members::One(url) => url.clone(),
        Members::List(list) => match &**list {
            [Member::Url(url) | Member::Weighted { url, .. }] => url.clone(),
            list => count(list.len(), "origin"),
        },
        Members::Kubernetes(source) => {
            let select = source.service.as_deref().or(source.selector.as_deref());
            let port = match &source.port {
                PortRef::Number(port) => port.to_string(),
                PortRef::Name(name) => name.clone(),
            };
            format!(
                "kubernetes {}/{}:{port}",
                source.namespace,
                select.unwrap_or_default()
            )
        }
    }
}

/// A matcher as a tree. Every key of a config's matcher must hold, so several are an `all`.
fn matcher(m: &Matcher) -> Value {
    let one = |test: &str, values: &OneOrMany| json!({ "test": test, "values": values.as_slice() });
    let named = |test: &str, name: &str, values: &[String]| json!({ "test": test, "name": name, "values": values });
    let mut tests = Vec::new();
    tests.extend(m.path.iter().map(|values| one("path", values)));
    tests.extend(
        m.path_regex
            .iter()
            .map(|re| json!({ "test": "pathRegex", "values": [re] })),
    );
    tests.extend(m.method.iter().map(|values| one("method", values)));
    for (name, values) in m.header.iter().flatten() {
        tests.push(named("header", name, values.as_slice()));
    }
    for (name, regex) in m.header_regex.iter().flatten() {
        tests.push(named("headerRegex", name, std::slice::from_ref(regex)));
    }
    for (name, values) in m.query.iter().flatten() {
        tests.push(named("query", name, values.as_slice()));
    }
    if let (Some(value), Some(set)) = (&m.value, &m.in_) {
        tests.push(named("value", value, set));
    }
    if let (Some(value), Some(regex)) = (&m.value, &m.regex) {
        tests.push(named("valueRegex", value, std::slice::from_ref(regex)));
    }
    tests.extend(
        m.file
            .iter()
            .map(|probe| named("file", &probe.root, &probe.paths)),
    );
    tests.extend(
        m.after
            .iter()
            .map(|after| json!({ "test": "after", "values": [after.0] })),
    );
    for (test, list) in [("all", &m.all), ("any", &m.any), ("none", &m.none)] {
        if let Some(list) = list {
            let of: Vec<Value> = list.iter().map(matcher).collect();
            tests.push(json!({ "test": test, "of": of }));
        }
    }
    match tests.len() {
        1 => tests.remove(0),
        _ => json!({ "test": "all", "of": tests }),
    }
}

fn edits(headers: &BTreeMap<String, Option<String>>) -> Vec<Value> {
    let edit = |(name, value)| json!({ "name": name, "value": value });
    headers.iter().map(edit).collect()
}

fn names(headers: &BTreeMap<String, Option<String>>) -> String {
    let names: Vec<&str> = headers.keys().map(String::as_str).collect();
    names.join(", ")
}

fn encoding(name: config::EncodingName) -> &'static str {
    match name {
        config::EncodingName::Br => "br",
        config::EncodingName::Zstd => "zstd",
        config::EncodingName::Gzip => "gzip",
    }
}

/// A number of bytes in the largest unit that leaves no remainder.
pub(super) fn size(bytes: u64) -> String {
    const UNITS: [(u64, &str); 6] = [
        (1 << 30, "GiB"),
        (1_000_000_000, "GB"),
        (1 << 20, "MiB"),
        (1_000_000, "MB"),
        (1 << 10, "KiB"),
        (1_000, "KB"),
    ];
    match UNITS
        .iter()
        .find(|(unit, _)| bytes >= *unit && bytes.is_multiple_of(*unit))
    {
        Some((unit, name)) => format!("{} {name}", bytes / unit),
        None => count(usize::try_from(bytes).unwrap_or(usize::MAX), "byte"),
    }
}

fn count(n: usize, noun: &str) -> String {
    format!("{n} {noun}{}", if n == 1 { "" } else { "s" })
}

pub(crate) fn ms(duration: Duration) -> u64 {
    u64::try_from(duration.as_millis()).unwrap_or(u64::MAX)
}
