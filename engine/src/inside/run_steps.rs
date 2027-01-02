//! Child of `route`: the step loops of upstreamer's `run_steps` and `run_careful`, which also
//! write down what each step did. Conditions and actions run through `eval`, `holds`, `partly`
//! and `apply`, upstreamer's own.

use super::*;
use crate::exchange::PendingOp;
use crate::plan::{Check, KeyPlan};
use crate::plan::template::{Part, Placeholder, Template};
use crate::play::json;
use crate::play::tape::{self, lossy};
use serde_json::Value;

pub(super) fn run_steps<'p>(
    plan: &'p Plan,
    kind: BlockKind,
    steps: &'p [Step],
    ex: &mut Exchange,
    fx: &mut Effects<'_>,
) -> Flow<'p> {
    for step in steps {
        let id = step.name.as_deref().unwrap_or_default();
        let in_error = ex.error.is_some();
        let every = met(plan, step, true, ex, fx);
        let partly = match every || met(plan, step, false, ex, fx) {
            true if every => Partly::Run,
            true => partly(&step.action, kind),
            false => Partly::Skip,
        };
        let because = step.when.as_ref().map(|cond| {
            let every = every || partly == Partly::Skip;
            explain(plan, cond, every, ex, fx)
        });
        if partly == Partly::Skip {
            tape::step(id, false, because, in_error);
            continue;
        }
        let at = tape::step(id, true, because, in_error);
        if partly == Partly::Refuse {
            let status = Status::BAD_REQUEST;
            tape::did(at, json!({ "kind": "ambiguous", "refused": status.code() }));
            return Flow::Answer(Outcome::Error(status));
        }
        // `explain` leaves the captures of every regex of the condition, met or not.
        met(plan, step, every, ex, fx);
        let before = Before::of(&step.action, ex, fx);
        if let Action::Block(nested) = &step.action {
            let of = match nested.kind {
                BlockKind::Seq => "routes",
                BlockKind::First => "firstOf",
            };
            tape::did(at, json!({ "kind": "enter", "block": of }));
        }
        let flow = apply(plan, &step.action, ex, fx);
        if !matches!(step.action, Action::Block(_)) {
            tape::did(at, before.after(plan, &step.action, &flow, ex));
        }
        if let Flow::Answer(outcome) = flow {
            return Flow::Answer(outcome);
        }
        if kind == BlockKind::First {
            break;
        }
    }
    Flow::Next
}

/// Whether the step's `when` holds: for `every` reading of the path, or for one. Most paths have
/// a single reading, and then it is `eval`'s to say.
fn met(plan: &Plan, step: &Step, every: bool, ex: &mut Exchange, fx: &mut Effects<'_>) -> bool {
    ex.captures.clear();
    (step.when.as_ref()).is_none_or(|cond| verdict(plan, cond, every, ex, fx))
}

fn verdict(plan: &Plan, cond: &Cond, every: bool, ex: &mut Exchange, fx: &mut Effects<'_>) -> bool {
    match ex.req.is_ambiguous() {
        true => holds(plan, cond, every, ex, fx),
        false => eval(plan, cond, ex, fx),
    }
}

/// A condition with what each of its tests looked at and whether it held. Every test is
/// evaluated, also those a request never gets to because an earlier one settled the matter.
/// `every`: see [`met`].
fn explain(
    plan: &Plan,
    cond: &Cond,
    every: bool,
    ex: &mut Exchange,
    fx: &mut Effects<'_>,
) -> Value {
    let ok = verdict(plan, cond, every, ex, fx);
    let every = every != matches!(cond, Cond::None(_));
    let (test, of) = match cond {
        Cond::Test(t) => return tested(t, ok, ex, fx),
        Cond::All(of) => ("all", of),
        Cond::Any(of) => ("any", of),
        Cond::None(of) => ("none", of),
    };
    let of: Vec<Value> = of.iter().map(|c| explain(plan, c, every, ex, fx)).collect();
    json!({ "test": test, "ok": ok, "of": of })
}

fn tested(t: &Test, ok: bool, ex: &mut Exchange, fx: &Effects<'_>) -> Value {
    let header = |ex: &mut Exchange, name: &HeaderName| {
        let got = joined(ex, name, lossy).map_or(Value::Null, Value::from);
        (Some(lossy(&name.name)), got)
    };
    let (test, (name, got)) = match t {
        Test::Path(_) => ("path", (None, paths(ex).into())),
        Test::PathRegex { .. } => ("pathRegex", (None, paths(ex).into())),
        Test::Method(_) => ("method", (None, lossy(ex.req.method_bytes()).into())),
        Test::Header { name, .. } => ("header", header(ex, name)),
        Test::HeaderRegex { name, .. } => ("headerRegex", header(ex, name)),
        Test::Query { key, .. } => {
            let got: Vec<String> = query_values(ex.req.query(), key).map(lossy).collect();
            let got = match got.is_empty() {
                true => Value::Null,
                false => got.join(", ").into(),
            };
            ("query", (Some(lossy(key)), got))
        }
        Test::ValueIn { value, .. } => {
            let span = value.expand(ex);
            ("value", (None, lossy(ex.arena.get(span)).into()))
        }
        Test::ValueRegex { value, .. } => {
            let span = value.expand(ex);
            ("valueRegex", (None, lossy(ex.arena.get(span)).into()))
        }
        Test::File(probe) => ("file", (None, candidates(probe, ex).join(", ").into())),
        Test::After(_) => ("after", (None, fx.now.into())),
    };
    match name {
        Some(name) => json!({ "test": test, "name": name, "got": got, "ok": ok }),
        None => json!({ "test": test, "got": got, "ok": ok }),
    }
}

/// The path, or all that origins read in it.
fn paths(ex: &Exchange) -> String {
    let paths: Vec<String> = ex.req.readings().map(lossy).collect();
    paths.join(" or ")
}

fn candidates(probe: &FileProbe, ex: &mut Exchange) -> Vec<String> {
    let Some(root) = probe.root.expand(ex) else {
        return Vec::new();
    };
    let root = lossy(ex.arena.get(root));
    probe
        .paths
        .iter()
        .map(|path| {
            let rel = path.expand(ex);
            let rel = lossy(ex.arena.get(rel));
            format!(
                "{}/{}",
                root.trim_end_matches('/'),
                rel.trim_start_matches('/')
            )
        })
        .collect()
}

/// What an action's effect is told apart from.
struct Before {
    uri: String,
    pending: usize,
    probed: Option<(Vec<String>, Option<String>)>,
}

impl Before {
    fn of(action: &Action, ex: &mut Exchange, fx: &mut Effects<'_>) -> Before {
        let probed = match action {
            Action::TryFiles(probe) => {
                let tried = candidates(probe, ex);
                let found = probe_first(probe, ex, fx).map(|span| lossy(ex.arena.get(span)));
                Some((tried, found))
            }
            _ => None,
        };
        Before {
            uri: uri(ex),
            pending: ex.pending.ops.len(),
            probed,
        }
    }

    fn after(self, plan: &Plan, action: &Action, flow: &Flow<'_>, ex: &mut Exchange) -> Value {
        let mut did = match action {
            Action::Set(assigns) => {
                let vars: serde_json::Map<String, Value> = assigns
                    .iter()
                    .map(|(id, _)| {
                        let name = plan.var_names[usize::from(id.0)].to_string();
                        let value = ex.vars[usize::from(id.0)].map(|span| lossy(ex.arena.get(span)));
                        (name, value.unwrap_or_default().into())
                    })
                    .collect();
                json!({ "kind": "set", "vars": vars })
            }
            Action::Rewrite(_) | Action::StripPrefix(_) => {
                json!({ "kind": "rewrite", "from": self.uri, "to": uri(ex) })
            }
            Action::TryFiles(_) => {
                let (tried, found) = self.probed.unwrap_or_default();
                json!({
                    "kind": "tryFiles", "tried": tried, "found": found,
                    "from": self.uri, "to": uri(ex),
                })
            }
            Action::ResponseHeaders(_) => {
                let edits: Vec<Value> = ex.pending.ops[self.pending..]
                    .iter()
                    .map(|op| pending(op, ex))
                    .collect();
                json!({ "kind": "responseHeaders", "edits": edits })
            }
            Action::RequestHeaders(ops) => {
                let edits: Vec<Value> = ops
                    .iter()
                    .map(|op| {
                        let value = op.value.as_ref().and(ex.req.fields.values(&op.name).last());
                        json!({ "name": lossy(&op.name.name), "value": value.map(lossy) })
                    })
                    .collect();
                json!({ "kind": "requestHeaders", "edits": edits })
            }
            Action::Encode(set) => {
                let encodings: Vec<String> = set.iter().map(|e| lossy(e.token())).collect();
                json!({ "kind": "encode", "encodings": encodings })
            }
            Action::Limit(limit) => {
                let key = key_text(&limit.key, ex);
                json!({ "kind": "limit", "shared": key.is_none(), "key": key })
            }
            Action::MaxBody(max) => json!({ "kind": "maxBody", "bytes": max }),
            // What came of the check is written down when it is made.
            Action::Auth(auth) => match &auth.check {
                Check::Forward(_) => json!({ "kind": "forwardAuth" }),
                Check::Basic(plan) => tape::asks_for_login(plan),
            },
            Action::Answer(..) => match flow {
                Flow::Answer(outcome) => answered(outcome, ex),
                Flow::Next => Value::Null,
            },
            Action::Block(_) => Value::Null,
        };
        // A rewrite to something that is no path answers 400 where it stands.
        if let (Flow::Answer(Outcome::Error(status)), Some(did)) = (flow, did.as_object_mut())
            && !matches!(action, Action::Answer(..))
        {
            did.insert("refused".into(), status.code().into());
        }
        did
    }
}

fn answered(outcome: &Outcome<'_>, ex: &Exchange) -> Value {
    let text = |span: &ASpan| lossy(ex.arena.get(*span));
    match outcome {
        Outcome::Proxy(_) | Outcome::Cached(_) => json!({ "kind": "answer", "with": "proxy" }),
        Outcome::Files { root, .. } => {
            json!({ "kind": "answer", "with": "files", "root": text(root) })
        }
        Outcome::Respond { status, body } => json!({
            "kind": "answer", "with": "respond", "status": status.code(), "body": text(body),
        }),
        Outcome::Redirect { status, location } => json!({
            "kind": "answer", "with": "redirect", "status": status.code(), "location": text(location),
        }),
        Outcome::Error(status) => {
            json!({ "kind": "answer", "with": "error", "status": status.code() })
        }
        Outcome::Metrics => json!({ "kind": "answer", "with": "metrics" }),
        Outcome::AcmeChallenge => json!({ "kind": "answer", "with": "acmeChallenge" }),
        Outcome::Auth(_) | Outcome::Answered => unreachable!("no terminal step ends so"),
    }
}

fn pending(op: &PendingOp, ex: &Exchange) -> Value {
    json!({
        "name": lossy(ex.arena.get(op.name)),
        "value": op.value.map(|value| lossy(ex.arena.get(value))),
    })
}

/// A request's key under a `limit` step or a hash policy. `None` for a constant, which is
/// every request's.
pub(crate) fn key_text(key: &KeyPlan, ex: &mut Exchange) -> Option<String> {
    let span = match key {
        KeyPlan::Const(_) => return None,
        KeyPlan::Template(template) => template.expand(ex),
        KeyPlan::RemoteHost => placeholder(Placeholder::RemoteHost, ex),
        KeyPlan::RemoteNet => placeholder(Placeholder::RemoteNet, ex),
        KeyPlan::Header(name) => placeholder(Placeholder::Header(name.clone()), ex),
    };
    Some(lossy(ex.arena.get(span)))
}

fn placeholder(placeholder: Placeholder, ex: &mut Exchange) -> ASpan {
    Template::from_parts(vec![Part::Ph(placeholder)]).expand(ex)
}

/// The path and query the next step sees.
fn uri(ex: &Exchange) -> String {
    let path = lossy(ex.req.path().as_bytes());
    match ex.req.query() {
        Some(query) => format!("{path}?{}", lossy(query)),
        None => path,
    }
}
