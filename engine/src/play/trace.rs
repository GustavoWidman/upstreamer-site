//! One request through the pipeline: which listener and site take it, what each step does, and
//! what comes out.

use super::cache;
use super::map::{discovery, kind_name, listener_id, origin_id, policy, pool_id, size, url};
use super::named::{self, site_id};
use super::tape::{self, Forward, Phase, lossy, pairs};
use crate::auth::logins::Remembered;
use crate::cache::{Cache, CoreCache};
use crate::discover::{Found, SourceKey, SourceState};
use crate::exchange::{AuthResult, ConnInfo, Exchange, Proto, Scheme};
use crate::limit::Limiters;
use crate::msg::{Known, Status};
use crate::pipeline::{self, Response};
use crate::plan::{
    Action, BalancePlan, BasicPlan, Check, KubePort, ListenerKind, ListenerSpec, MembersPlan,
    OriginId, Plan, PoolId, SourceSpec, Target, Terminal,
};
use crate::play::json;
use crate::proto::Intake;
use crate::runtime::{Core, CoreSnapshot, RegexCaches};
use crate::stand::body::Body;
use crate::stand::catalog::{Catalog, ETAG};
use crate::stand::interim::Interim;
use crate::stand::metrics::Counters;
use crate::stand::pool::Pools;
use crate::stand::runtime::Clock;
use crate::stand::store::Left;
use crate::upstream::health::hold_out;
use crate::upstream::{Registry, Upstreams};
use base64ct::{Base64, Encoding};
use serde::Deserialize;
use serde_json::Value;
use std::cell::{Cell, RefCell};
use std::collections::BTreeMap;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::pin::pin;
use std::rc::Rc;
use std::sync::Arc;
use std::task::{Context, Waker};

/// The health clock while a request is traced. Ejections end after it.
const NOW: u32 = 1;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Wire {
    #[serde(default)]
    method: Option<String>,
    url: String,
    #[serde(default)]
    protocol: Option<String>,
    #[serde(default)]
    headers: Vec<(String, String)>,
    client: String,
    #[serde(default)]
    files: Option<Vec<String>>,
    #[serde(default)]
    now: Option<i64>,
    #[serde(default)]
    down: Vec<String>,
    #[serde(default)]
    auth: BTreeMap<String, u16>,
    #[serde(default)]
    login: Login,
    #[serde(default)]
    user: Option<String>,
}

/// What the client answers when a `basicAuth` step asks for a login.
#[derive(Clone, Copy, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Login {
    #[default]
    Right,
    Wrong,
    None,
}

/// The password of every user in a trace. Nothing compares it with a hash.
const PASSWORD: &str = "made-up";

#[derive(Clone)]
pub(crate) struct Request {
    method: String,
    https: bool,
    /// The host of the URL without its port, for choosing a listener.
    host: String,
    port: u16,
    /// What a client puts in `Host` or `:authority`: the port only when it is not the default.
    authority: String,
    target: String,
    protocol: Proto,
    headers: Vec<(String, String)>,
    client: SocketAddr,
    files: Option<Vec<String>>,
    now: Option<i64>,
    down: Vec<String>,
    /// The statuses that auth servers answer.
    auth: Vec<(String, Status)>,
    login: Login,
    user: Option<String>,
}

impl Request {
    pub fn read(value: &Value) -> Result<Request, String> {
        let wire = Wire::deserialize(value).map_err(|e| format!("the request: {e}"))?;
        let protocol = match wire.protocol.as_deref() {
            None | Some("h1") => Proto::H1,
            Some("h2") => Proto::H2,
            Some("h3") => Proto::H3,
            Some(other) => return Err(format!("unknown protocol {other:?}: h1, h2 or h3")),
        };
        let client = match wire.client.parse::<IpAddr>() {
            Ok(ip) => SocketAddr::new(ip, 50000),
            Err(_) => wire
                .client
                .parse()
                .map_err(|_| format!("the client is not an IP address: {:?}", wire.client))?,
        };
        let (scheme, rest) = wire
            .url
            .split_once("://")
            .ok_or_else(|| format!("the URL names no scheme: {:?}", wire.url))?;
        let https = match scheme.to_ascii_lowercase().as_str() {
            "http" => false,
            "https" => true,
            _ => return Err(format!("the URL is neither http nor https: {:?}", wire.url)),
        };
        // A fragment stays with the client.
        let rest = rest.split('#').next().unwrap_or_default();
        let (authority, path) = rest.split_at(rest.find(['/', '?']).unwrap_or(rest.len()));
        let (host, port) = match authority.rsplit_once(':') {
            Some((host, port)) if !port.contains(']') => (host, port),
            _ => (authority, ""),
        };
        let default = if https { 443 } else { 80 };
        let port = match port {
            "" => default,
            port => port
                .parse()
                .map_err(|_| format!("the URL's port is not one: {port:?}"))?,
        };
        if host.is_empty() {
            return Err(format!("the URL names no host: {:?}", wire.url));
        }
        let mut auth = Vec::new();
        for (server, code) in wire.auth {
            match Status::new(code).filter(|_| code >= 200) {
                Some(status) => auth.push((server, status)),
                None => return Err(format!("no server answers with the status {code}")),
            }
        }
        let slash = if path.starts_with('/') { "" } else { "/" };
        Ok(Request {
            method: wire.method.unwrap_or_else(|| "GET".to_owned()),
            https,
            authority: match port == default {
                true => host.to_owned(),
                false => format!("{host}:{port}"),
            },
            host: host.trim_matches(['[', ']']).to_owned(),
            port,
            target: format!("{slash}{}", encoded(path)),
            protocol,
            headers: wire.headers,
            client,
            files: wire.files,
            now: wire.now,
            down: wire.down,
            auth,
            login: wire.login,
            user: wire.user,
        })
    }

    /// The request a browser sends next, once `step` has answered this one with a challenge and
    /// the visitor has filled in the question. `None` when it had a login, or the visitor has
    /// none to give.
    fn logged_in(&self, step: &BasicPlan) -> Option<Request> {
        if self.login == Login::None || self.names("authorization") {
            return None;
        }
        let first = || step.users.first().map(|user| user.name.to_string());
        let name = self.user.clone().or_else(first)?;
        let login = Base64::encode_string(format!("{name}:{PASSWORD}").as_bytes());
        let mut next = self.clone();
        next.headers
            .push(("authorization".to_owned(), format!("Basic {login}")));
        Some(next)
    }

    fn scheme(&self) -> &'static str {
        if self.https { "https" } else { "http" }
    }

    /// The kind of listener that takes this request, or why there can be none.
    fn kind(&self) -> Result<ListenerKind, String> {
        match (self.https, self.protocol) {
            (false, Proto::H1) => Ok(ListenerKind::Http),
            (false, _) => Err(
                "over plain http upstreamer speaks HTTP/1.1 only: HTTP/2 and HTTP/3 need https"
                    .to_owned(),
            ),
            (true, Proto::H1 | Proto::H2) => Ok(ListenerKind::Https),
            (true, Proto::H3) => Ok(ListenerKind::Quic),
        }
    }

    /// The HTTP/1.1 head a client sends for this request.
    fn head(&self) -> Vec<u8> {
        let mut head = format!("{} {} HTTP/1.1\r\n", self.method, self.target);
        if !self.names("host") {
            head.push_str(&format!("host: {}\r\n", self.authority));
        }
        for (name, value) in &self.headers {
            head.push_str(&format!("{name}: {value}\r\n"));
        }
        head.push_str("\r\n");
        head.into_bytes()
    }

    /// The fields an HTTP/2 or HTTP/3 client sends for it.
    fn fields(&self) -> Vec<(Vec<u8>, Vec<u8>)> {
        let pseudo = [
            (":method", self.method.as_str()),
            (":scheme", self.scheme()),
            (":authority", &self.authority),
            (":path", &self.target),
        ];
        let pseudo = pseudo.map(|(name, value)| (name.into(), value.into()));
        let regular = self
            .headers
            .iter()
            .map(|(name, value)| (name.to_ascii_lowercase().into(), value.as_bytes().to_vec()));
        pseudo.into_iter().chain(regular).collect()
    }

    fn names(&self, name: &str) -> bool {
        self.headers
            .iter()
            .any(|(n, _)| n.eq_ignore_ascii_case(name))
    }
}

/// A path and query as a browser sends them: what cannot stand in a request line is escaped.
fn encoded(target: &str) -> String {
    let mut out = String::with_capacity(target.len());
    for b in target.bytes() {
        match b.is_ascii_graphic() {
            true => out.push(char::from(b)),
            false => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

/// Traces `request` under a named plan. `map` is the config's map, which names error routes.
pub(crate) fn trace(mut plan: Plan, map: &Value, request: &Request, now: i64) -> Value {
    // One request needs one line of buckets, whatever the table's size will be.
    for limit in plan.limits.iter_mut() {
        limit.slots = limit.slots.min(8);
    }
    traced(Arc::new(plan), map, request, now)
}

fn traced(plan: Arc<Plan>, map: &Value, request: &Request, now: i64) -> Value {
    let chosen = request
        .kind()
        .and_then(|kind| listener(&plan, request, kind));
    let (index, why) = match chosen {
        Ok(chosen) => chosen,
        Err(why) => return unreached(None, json!({ "kind": "noListener", "reason": why })),
    };
    let key = plan.listeners[index].key;
    let seen = json!({
        "id": listener_id(index), "address": key.addr.to_string(), "kind": kind_name(key.kind),
        "why": why,
    });
    if request.https
        && let Err(reason) = certified(&plan, &request.host)
    {
        let outcome = json!({ "kind": "noCertificate", "reason": reason });
        return unreached(Some(seen), outcome);
    }
    let conn = ConnInfo {
        remote: request.client,
        scheme: if request.https {
            Scheme::Https
        } else {
            Scheme::Http
        },
        proto: request.protocol,
        listener: key,
    };
    let mut ex = Exchange::new(conn, plan.var_count);
    let intake = match request.protocol {
        Proto::H1 => crate::proto::http1(&request.head(), &plan.server, &mut ex),
        proto => {
            let http3 = proto == Proto::H3;
            crate::proto::stream(http3, &request.fields(), &plan.server, &mut ex)
        }
    };
    let body = match intake {
        Intake::Run(body) => body,
        Intake::Refused(status) => {
            let reason = "the request itself is refused, before a site is looked for";
            let outcome = json!({ "kind": "refused", "status": status.code(), "reason": reason });
            return unreached(Some(seen), outcome);
        }
        Intake::Reset => {
            let reason = "a malformed request: its stream is reset, without a response";
            let outcome = json!({ "kind": "refused", "status": null, "reason": reason });
            return unreached(Some(seen), outcome);
        }
    };

    let has_body = !body.replayable();
    let upstreams = upstreams(&plan);
    let (down, mut notes) = down(&plan, &upstreams, request);
    let auth = told(&plan, request, &mut notes);
    let snap = Rc::new(CoreSnapshot {
        limits: Limiters::carry(&plan, None),
        cache: Cache::carry(&plan, None, &mut Left::default())
            .map(|cache| Rc::new(CoreCache::new(cache))),
        metrics: plan.metrics.then_some(Counters),
        plan,
        upstreams,
    });
    let core = Core {
        index: 0,
        regex: RefCell::new(RegexCaches::for_plan(&snap.plan)),
        catalog: RefCell::new(Catalog::of(request.files.as_deref())),
        upstreams: Pools::default(),
        clock: Clock {
            unix: Cell::new(request.now.unwrap_or(now)),
            mono: Cell::new(NOW),
        },
        down,
        auth,
        logins: RefCell::new(Remembered {
            right: request.login == Login::Right,
        }),
        snapshot: snap.clone(),
    };
    let mut response = Response::slot();
    tape::take();
    {
        let handled = pipeline::handle(&core, &snap, &mut ex, body, Interim::none(), &mut response);
        let mut context = Context::from_waker(Waker::noop());
        // Nothing the stand-ins do ever waits.
        if pin!(handled).poll(&mut context).is_pending() {
            return super::report::broken("a request was left waiting");
        }
    }
    let tape = tape::take();
    let plan = &*snap.plan;
    if let Some(next) = challenged(plan, &tape.main).and_then(|step| request.logged_in(step)) {
        return traced(snap.plan.clone(), map, &next, now);
    }
    let view = View {
        plan,
        upstreams: &snap.upstreams,
        ex: &ex,
        has_body,
        response: &response,
    };
    let Some(site) = ex.site.map(|id| usize::from(id.0)) else {
        let host = lossy(ex.req.host());
        let reason = format!("no site on this listener serves the host {host:?}");
        let status = response.head.status.code();
        let outcome = json!({ "kind": "noSite", "status": status, "reason": reason });
        return unreached(Some(seen), outcome);
    };
    let failed = ex.error.map(|error| error.status);
    let main = view.outcome(tape.main, failed);
    let error = failed.map(|status| {
        let route = plan.sites[site]
            .errors
            .iter()
            .position(|route| route.statuses.is_empty() || route.statuses.contains(&status));
        let route = route.and_then(|i| map["sites"][site]["errors"][i].get("id").cloned());
        let (events, mut outcome) = view.outcome(tape.error, None);
        if outcome.is_null() {
            let status = response.head.status.code();
            outcome = json!({ "kind": "bare", "status": status });
        }
        json!({ "status": status.code(), "route": route, "events": events, "outcome": outcome })
    });
    let host = lossy(ex.req.host());
    let hosts = &plan.listeners[index].hosts;
    let pattern = crate::plan::host::matched(hosts, ex.req.host()).map(|p| p.to_string());
    let why = match &pattern {
        Some(pattern) if pattern.eq_ignore_ascii_case(&host) => format!("it lists the host {host}"),
        Some(pattern) => format!("its host {pattern} takes {host}"),
        None => "it takes every host".to_owned(),
    };
    let derived = map["sites"][site]["derived"].clone();
    json!({
        "ok": true,
        "listener": seen,
        "site": {
            "id": site_id(plan, site),
            "name": &*plan.sites[site].name,
            "derived": &derived,
            "host": pattern,
            "why": why,
        },
        "client": {
            "ip": ex.client.to_string(),
            "peer": ex.conn.remote.ip().to_string(),
            "trustedPeer": ex.trusted_peer,
        },
        "redirectsToHttps": derived == "httpsRedirect" && response.head.status.code() == 308,
        "events": main.0,
        "outcome": main.1,
        "error": error,
        "response": view.response(site),
        "notes": notes,
    })
}

/// The `basicAuth` step that refused the request.
fn challenged<'p>(plan: &'p Plan, main: &Phase) -> Option<&'p BasicPlan> {
    let last = main.events.last()?;
    last["did"].get("refused")?;
    match &named::steps(plan).get(last["step"].as_str()?)?.action {
        Action::Auth(auth) => match &auth.check {
            Check::Basic(step) => Some(step),
            Check::Forward(_) => None,
        },
        _ => None,
    }
}

/// A request that no site's steps ever saw.
fn unreached(listener: Option<Value>, outcome: Value) -> Value {
    json!({
        "ok": true, "listener": listener, "site": null, "client": null,
        "redirectsToHttps": false, "events": [], "outcome": outcome, "error": null,
        "response": null, "notes": [],
    })
}

/// The listener a connection to the URL's host and port reaches, and why that one.
fn listener(plan: &Plan, request: &Request, kind: ListenerKind) -> Result<(usize, String), String> {
    let port = request.port;
    let all = || plan.listeners.iter().enumerate();
    let on_port: Vec<(usize, &ListenerSpec)> = all()
        .filter(|(_, l)| l.key.addr.port() == port && l.key.kind == kind)
        .collect();
    if on_port.is_empty() {
        let others = all().filter(|(_, l)| l.key.addr.port() == port);
        let others: Vec<&str> = others.map(|(_, l)| kind_name(l.key.kind)).collect();
        return Err(match others.is_empty() {
            true => format!("nothing listens on port {port}"),
            false => format!(
                "port {port} is open for {}, not for {}",
                others.join(" and "),
                kind_name(kind),
            ),
        });
    }
    let address = match request.host.eq_ignore_ascii_case("localhost") {
        true => Some(IpAddr::V4(Ipv4Addr::LOCALHOST)),
        false => request.host.parse::<IpAddr>().ok(),
    };
    let found = |(i, l): &(usize, &ListenerSpec), why: &str| (*i, format!("{} {why}", l.key.addr));
    if let Some(ip) = address {
        let exact = on_port.iter().find(|(_, l)| l.key.addr.ip() == ip);
        if let Some(l) = exact {
            return Ok(found(l, "is the address of the URL"));
        }
        let any: IpAddr = match ip {
            IpAddr::V4(_) => Ipv4Addr::UNSPECIFIED.into(),
            IpAddr::V6(_) => Ipv6Addr::UNSPECIFIED.into(),
        };
        let wildcard = on_port.iter().find(|(_, l)| l.key.addr.ip() == any);
        return match wildcard {
            Some(l) => Ok(found(l, "takes every address of the machine")),
            None => Err(format!("nothing listens on {}", SocketAddr::new(ip, port))),
        };
    }
    // Which address a name leads to is the DNS's matter: a listener that serves it is assumed.
    let name = request.host.to_ascii_lowercase();
    let name = name.strip_suffix('.').unwrap_or(&name).as_bytes();
    let serving = on_port.iter().find(|(_, l)| l.hosts.lookup(name).is_some());
    match serving {
        Some(l) => Ok(found(l, "is on the URL's port and has a site for its host")),
        None => Ok(found(&on_port[0], "is on the URL's port")),
    }
}

/// Whether a TLS handshake for `host` succeeds, chosen as upstreamer's `CertStore::get` does:
/// the exact name on any site, then the wildcard one label up.
fn certified(plan: &Plan, host: &str) -> Result<(), String> {
    if host.parse::<IpAddr>().is_ok() {
        return Err(
            "a client names no server in the handshake for an IP address, and upstreamer \
                    chooses a certificate by name: the handshake fails"
                .to_owned(),
        );
    }
    let name = host.to_ascii_lowercase();
    let name = name.strip_suffix('.').unwrap_or(&name);
    let wildcard = name
        .split_once('.')
        .map(|(_, parent)| format!("*.{parent}"));
    let mut names = plan.certs.iter().flat_map(|cert| cert.names.iter());
    let known = names.any(|listed| {
        let listed = listed.to_ascii_lowercase();
        let listed = listed.strip_suffix('.').unwrap_or(&listed);
        listed == name || wildcard.as_deref() == Some(listed)
    });
    match known {
        true => Ok(()),
        false => Err(format!(
            "no certificate is for {name}, so the TLS handshake fails before a request is sent"
        )),
    }
}

/// The origins of the plan, and for each discovery source one that stands for those it will
/// report.
fn upstreams(plan: &Plan) -> Arc<Upstreams> {
    let mut registry = Registry::new(1);
    let mut built = registry.build(plan);
    for source in plan.sources.iter() {
        let SourceSpec::Kubernetes(kube) = source;
        let port = match kube.watch.port {
            KubePort::Number(port) => port,
            KubePort::Name(_) => 0,
        };
        let found = Found {
            source: SourceKey::Kubernetes(kube.watch.clone()),
            endpoints: Arc::from([SocketAddr::from(([192, 0, 2, 1], port))]),
            state: SourceState::Synced,
        };
        built = registry.discovered(plan, found).unwrap_or(built);
    }
    built
}

/// The origin a request names by its URL, by `host:port` or by its id.
fn origin(plan: &Plan, name: &str) -> Option<OriginId> {
    let index = plan.origins.iter().enumerate().position(|(i, origin)| {
        let url = url(origin);
        let bare = url.split_once("://").map_or(&*url, |(_, rest)| rest);
        let wanted = name.trim_end_matches('/');
        wanted == url || wanted == bare || wanted == origin_id(OriginId(i as u16))
    });
    index.map(|index| OriginId(index as u16))
}

/// What the visitor says auth servers answer, and a note for each name that is none.
fn told(plan: &Plan, request: &Request, notes: &mut Vec<String>) -> Vec<(OriginId, Status)> {
    let steps = named::steps(plan);
    let asked = |id: &OriginId| {
        steps.values().any(|step| match &step.action {
            Action::Auth(auth) => match &auth.check {
                Check::Forward(plan) => plan.proxy.to == Target::Origin(*id),
                Check::Basic(_) => false,
            },
            _ => false,
        })
    };
    let mut told = Vec::new();
    for (name, status) in &request.auth {
        match origin(plan, name).filter(asked) {
            Some(id) => told.push((id, *status)),
            None => notes.push(format!("no step asks {name:?} about requests")),
        }
    }
    told
}

/// The origins the visitor says are down, put out of rotation as their checks would, and a
/// note for each name that is no origin.
fn down(plan: &Plan, upstreams: &Upstreams, request: &Request) -> (Vec<OriginId>, Vec<String>) {
    let (mut down, mut notes) = (Vec::new(), Vec::new());
    for name in &request.down {
        match origin(plan, name) {
            Some(id) => down.push(id),
            None => notes.push(format!(
                "{name:?} is down, but no step sends requests to it"
            )),
        }
    }
    for pool in plan.pools.iter() {
        if let MembersPlan::Static(members) = &pool.members {
            for (id, _) in members.iter().filter(|(id, _)| down.contains(id)) {
                hold_out(upstreams.origin(*id), pool.passive.as_ref(), NOW);
            }
        }
    }
    (down, notes)
}

struct View<'a> {
    plan: &'a Plan,
    upstreams: &'a Upstreams,
    ex: &'a Exchange,
    has_body: bool,
    response: &'a Response,
}

impl View<'_> {
    /// The events of a phase, and what the step that ended it led to. `failed` is the status
    /// the phase handed to the error routes. `Null` when no step ended it.
    fn outcome(&self, phase: Phase, failed: Option<Status>) -> (Vec<Value>, Value) {
        let failed = failed.map(Status::code);
        let last = phase.events.last().filter(|event| event["matched"] == true);
        let last = last.map(|event| (event["step"].clone(), event["did"].clone()));
        let outcome = match last {
            Some((step, did)) if did["kind"] == "answer" => {
                let mut outcome = json!({ "kind": &did["with"], "step": step, "failed": failed });
                for key in ["root", "status", "body", "location"] {
                    if let Some(value) = did.get(key) {
                        outcome[key] = value.clone();
                    }
                }
                if let Some((path, assumed)) = &phase.served
                    && failed.is_none()
                {
                    outcome["path"] = path.as_str().into();
                    // Nobody said which files exist, so this one was taken to.
                    outcome["assumed"] = (*assumed).into();
                }
                if did["with"] == "proxy" {
                    self.proxied(phase.forward.as_ref(), &mut outcome);
                    self.cached(phase.cached.as_ref(), &mut outcome);
                }
                outcome
            }
            // A limit, a refusal of an auth step, a path that says too many things, or a rewrite
            // to something that is no path.
            Some((step, did)) if did.get("refused").is_some() => {
                json!({ "kind": "refused", "step": step, "status": &did["refused"] })
            }
            _ if failed.is_some() => json!({
                "kind": "noStep", "status": failed, "reason": "no step answered the request",
            }),
            None if self.turned_away() => json!({
                "kind": "refused", "status": Status::BAD_REQUEST.code(), "reason": self.unreadable(),
            }),
            _ => Value::Null,
        };
        (phase.events, outcome)
    }

    /// Whether the request was answered before the first step, on a site whose steps let requests
    /// through by their path and host: `auth::prepare` leaves its notes only when it passes one.
    fn turned_away(&self) -> bool {
        let site = self.ex.site.map(|id| &self.plan.sites[usize::from(id.0)]);
        site.is_some_and(|site| site.guarded) && self.ex.auth.is_none()
    }

    fn unreadable(&self) -> &'static str {
        match self.ex.req.clone().judge_path() {
            Err(_) => "origins could read this path in too many ways to check who may have it",
            Ok(()) => "an auth server could read this host as another one",
        }
    }

    /// Whose answer the client gets.
    fn from(&self) -> &'static str {
        let result = self.ex.auth.as_ref().and_then(|auth| auth.result);
        match (self.response.local, result) {
            (true, _) => "upstreamer",
            // One that went through the error routes left its status with the request.
            (_, Some(AuthResult::Denied)) if self.ex.error.is_none() => "auth",
            _ => "origin",
        }
    }

    /// What the response cache makes of the request, at a step that has one, and what the
    /// request removes from it.
    fn cached(&self, cached: Option<&tape::Cached>, outcome: &mut Value) {
        let steps = named::steps(self.plan);
        let step = outcome["step"].as_str().and_then(|step| steps.get(step));
        outcome["cache"] = match step.map(|step| &step.action) {
            Some(Action::Answer(Terminal::Cached(plan), _)) => {
                let answered = outcome["failed"].is_null();
                Some(cache::outcome(
                    &plan.cache,
                    self.ex,
                    self.has_body,
                    cached,
                    answered,
                ))
            }
            _ => None,
        }
        .into();
        let url = cached.and_then(|cached| cached.invalidates);
        outcome["invalidates"] = url.map(cache::hex).into();
    }

    fn proxied(&self, forward: Option<&Forward>, outcome: &mut Value) {
        let Some(forward) = forward else {
            outcome["reason"] = match self.ex.pending.max_body {
                Some(max) if outcome["failed"] == Status::CONTENT_TOO_LARGE.code() => {
                    format!(
                        "the body is over the limit of {}, so no origin gets it",
                        size(max)
                    )
                }
                // TRACE or OPTIONS with `Max-Forwards: 0`.
                _ => "Max-Forwards is 0, so upstreamer answers for itself".to_owned(),
            }
            .into();
            outcome["upstream"] = Value::Null;
            return;
        };
        outcome["upstream"] = forward.head.clone();
        let tried = |attempts: &[(OriginId, bool)]| -> Vec<Value> {
            let one = |(id, refused): &(OriginId, bool)| json!({ "origin": origin_id(*id), "refused": refused });
            attempts.iter().map(one).collect()
        };
        let id = match forward.to {
            Target::Origin(id) => {
                outcome["pool"] = Value::Null;
                outcome["origin"] = origin_id(id).into();
                outcome["url"] = url(&self.upstreams.origin(id).spec).into();
                outcome["attempts"] = tried(&forward.attempts).into();
                return;
            }
            Target::Pool(id) => id,
        };
        let pool = &self.plan.pools[usize::from(id.0)];
        outcome["pool"] = pool_id(id).into();
        outcome["policy"] = policy(&pool.balance).into();
        if let BalancePlan::Hash(_) = pool.balance {
            outcome["key"] = forward.key.clone().into();
        }
        if let MembersPlan::Discovered(source) = pool.members {
            // The members are pods, which only the running program learns of.
            outcome["source"] = discovery(&self.plan.sources[usize::from(source.0)]);
            outcome["origin"] = Value::Null;
            return;
        }
        let candidates = self.candidates(id);
        let eligible = candidates.iter().filter(|c| c["share"] != 0.0).count();
        let keyed = match &pool.balance {
            // A constant key has no text, and is a key all the same.
            BalancePlan::Hash(_) => forward.key.as_deref() != Some(""),
            _ => false,
        };
        let certain = keyed || eligible == 1;
        let picked = forward
            .attempts
            .last()
            .map(|(id, _)| *id)
            .filter(|_| certain);
        outcome["origin"] = picked.map(origin_id).into();
        outcome["url"] = picked.map(|id| url(&self.upstreams.origin(id).spec)).into();
        outcome["candidates"] = candidates.into();
        outcome["attempts"] = tried(&forward.attempts).into();
    }

    /// The members of a pool, each with the part of its requests it gets when all are alike.
    fn candidates(&self, pool: PoolId) -> Vec<Value> {
        let members = self.upstreams.members(pool);
        let all: Vec<(OriginId, u16)> = members
            .origins
            .iter()
            .copied()
            .zip(members.weights.iter().copied())
            .collect();
        let health = |id: OriginId| &self.upstreams.origin(id).health;
        let up = |&(id, weight): &(OriginId, u16)| weight > 0 && health(id).eligible(NOW);
        // With every member ejected, ejections are ignored: see `upstream::balance::Pass`.
        let none_up = !all.iter().any(up);
        let takes = |member: &(OriginId, u16)| {
            up(member) || (none_up && member.1 > 0 && !health(member.0).probe_down())
        };
        let total: u32 = all
            .iter()
            .filter(|m| takes(m))
            .map(|m| u32::from(m.1))
            .sum();
        all.iter()
            .map(|member| {
                let (id, weight) = *member;
                let share = match takes(member) {
                    true => f64::from(weight) / f64::from(total),
                    false => 0.0,
                };
                let state = match health(id) {
                    _ if weight == 0 => "drained",
                    health if health.probe_down() => "failingProbe",
                    health if health.ejected(NOW) => "ejected",
                    _ => "up",
                };
                json!({
                    "origin": origin_id(id), "url": url(&self.upstreams.origin(id).spec),
                    "weight": weight, "share": share, "state": state,
                })
            })
            .collect()
    }

    /// The response as far as upstreamer decides it. For an origin's answer that is what the
    /// config adds to it (`headers`) and takes from it (`removes`).
    fn response(&self, site: usize) -> Value {
        let head = &self.response.head;
        let shown = |name: &[u8], tag: Known, value: &[u8]| {
            !tag.hop_by_hop()
                // How the body is coded is the config's doing; how it is framed is not.
                && (!tag.framing() || tag == Known::ContentEncoding)
                && name != b"content-range"
                // The stand-in for a file's tag, which only the file could tell.
                && !(tag == Known::ETag && value.starts_with(&ETAG[..ETAG.len() - 1]))
        };
        let fields = head
            .fields
            .live()
            .filter(|(name, value, tag)| shown(name, *tag, value));
        let mut removes: Vec<String> = Vec::new();
        for op in self.plan.sites[site].headers.iter() {
            if op.value.is_none() {
                removes.push(lossy(&op.name.name));
            }
        }
        for op in self.ex.pending.ops.iter() {
            let name = lossy(self.ex.arena.get(op.name));
            removes.retain(|removed| *removed != name);
            if op.value.is_none() {
                removes.push(name);
            }
        }
        let from = self.from();
        json!({
            // An origin's status is its own.
            "status": (from != "origin").then(|| head.status.code()),
            "from": from,
            "headers": pairs(fields.map(|(name, value, _)| (name, value))),
            "removes": removes,
            "compressed": matches!(self.response.body, Body::Encoded),
        })
    }
}
