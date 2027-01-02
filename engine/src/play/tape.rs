//! What happened to the request being traced, written down where it happens.

use crate::cache::policy::Freshness;
use crate::exchange::AuthResult;
use crate::msg::{ResponseHead, Status};
use crate::plan::{BasicPlan, OriginId, Target};
use crate::play::json;
use crate::play::map::origin_id;
use crate::proto::h2::lines;
use serde_json::{Map, Value};
use std::cell::RefCell;

#[derive(Default)]
pub(crate) struct Tape {
    /// The steps the main route came to, then those of the error route.
    pub main: Phase,
    pub error: Phase,
    in_error: bool,
    /// The fields that the last `basicAuth` step writes for a user, without the name.
    writes: Vec<Value>,
}

#[derive(Default)]
pub(crate) struct Phase {
    pub events: Vec<Value>,
    pub forward: Option<Forward>,
    /// The file the file server read, and whether it was only assumed to exist.
    pub served: Option<(String, bool)>,
    pub cached: Option<Cached>,
}

/// What a request had to do with the response cache.
#[derive(Default)]
pub(crate) struct Cached {
    /// The hash of the URL and the key that it was looked up by.
    pub asked: Option<(u64, Vec<u8>)>,
    /// How long its response, which was stored, may be used.
    pub stored: Option<Freshness>,
    /// The hash of the URL whose responses it removed.
    pub invalidates: Option<u64>,
}

/// One proxy step's work.
pub(crate) struct Forward {
    pub to: Target,
    pub head: Value,
    /// The hash policy's key.
    pub key: Option<String>,
    /// The origins tried, and whether each refused the connection.
    pub attempts: Vec<(OriginId, bool)>,
}

impl Tape {
    fn phase(&mut self) -> &mut Phase {
        match self.in_error {
            true => &mut self.error,
            false => &mut self.main,
        }
    }
}

thread_local! {
    static TAPE: RefCell<Tape> = RefCell::default();
}

/// The tape since the last call, leaving an empty one.
pub(crate) fn take() -> Tape {
    TAPE.take()
}

/// A step the request came to. Returns where [`did`] says what it did.
pub(crate) fn step(id: &str, matched: bool, because: Option<Value>, in_error: bool) -> usize {
    TAPE.with_borrow_mut(|tape| {
        tape.in_error = in_error;
        let mut event = Map::new();
        event.insert("step".into(), id.into());
        event.insert("matched".into(), matched.into());
        event.insert("because".into(), because.into());
        event.insert("did".into(), Value::Null);
        let events = &mut tape.phase().events;
        events.push(event.into());
        events.len() - 1
    })
}

pub(crate) fn did(at: usize, did: Value) {
    TAPE.with_borrow_mut(|tape| {
        if let Some(event) = tape.phase().events.get_mut(at) {
            event["did"] = did;
        }
    });
}

pub(crate) fn forwarded(to: Target, head: Value, key: Option<String>) {
    TAPE.with_borrow_mut(|tape| {
        tape.phase().forward = Some(Forward {
            to,
            head,
            key,
            attempts: Vec::new(),
        });
    });
}

pub(crate) fn attempt(origin: OriginId, refused: bool) {
    TAPE.with_borrow_mut(|tape| {
        if let Some(forward) = &mut tape.phase().forward {
            forward.attempts.push((origin, refused));
        }
    });
}

/// The step the main route stopped at asked an auth server. `copies` are the fields the request
/// goes on with, if it does.
pub(crate) fn asked(
    server: OriginId,
    head: Value,
    answer: Option<&ResponseHead>,
    status: Status,
    copies: Vec<(String, Option<String>)>,
) {
    let result = match (answer, status.code()) {
        (None, _) => AuthResult::Failed,
        (_, 200..=299) => AuthResult::Passed,
        _ => AuthResult::Denied,
    };
    let fields = answer.map(|head| pairs(head.fields.live().map(|(name, value, _)| (name, value))));
    let copies: Vec<Value> = copies
        .into_iter()
        .map(|(name, value)| json!({ "name": name, "value": value }))
        .collect();
    let mut did = json!({
        "kind": "forwardAuth",
        "origin": origin_id(server),
        "ask": head,
        "answer": fields.map(|fields| json!({ "status": status.code(), "headers": fields })),
        "result": result.name(),
        "copies": copies,
    });
    if result != AuthResult::Passed {
        did["refused"] = status.code().into();
    }
    TAPE.with_borrow_mut(|tape| {
        if let Some(event) = tape.main.events.last_mut() {
            event["did"] = did;
        }
    });
}

/// The step the main route stopped at wants a login. Unless [`login`] says more, there is none.
pub(crate) fn asks_for_login(step: &BasicPlan) -> Value {
    let field = |name: &[u8]| json!({ "name": lossy(name), "value": null });
    let mut writes = Vec::new();
    if !step.forward_authorization {
        writes.push(field(b"authorization"));
    }
    writes.extend(step.user_header.iter().map(|header| field(&header.name)));
    TAPE.with_borrow_mut(|tape| tape.writes = writes);
    json!({
        "kind": "basicAuth", "user": null, "login": "none", "result": "denied",
        "refused": Status::UNAUTHORIZED.code(), "copies": [],
    })
}

/// The step the main route stopped at has read the login of `name`, who is one of its users or is
/// not. Unless it is [`right`], it is wrong.
pub(crate) fn login(name: &[u8], known: bool) {
    checked(|did, _| {
        did["user"] = lossy(name).into();
        did["login"] = if known { "wrong" } else { "unknown" }.into();
    });
}

pub(crate) fn right() {
    checked(|did, writes| {
        for field in writes.iter_mut().filter(|f| f["name"] != "authorization") {
            field["value"] = did["user"].clone();
        }
        *did = json!({
            "kind": "basicAuth", "user": &did["user"], "login": "right",
            "result": AuthResult::Passed.name(), "copies": std::mem::take(writes),
        });
    });
}

/// Hands on what the last step did, and the fields it writes for a user.
fn checked(note: impl FnOnce(&mut Value, &mut Vec<Value>)) {
    TAPE.with_borrow_mut(|tape| {
        if let Some(event) = tape.main.events.last_mut() {
            note(&mut event["did"], &mut tape.writes);
        }
    });
}

pub(crate) fn cached(note: impl FnOnce(&mut Cached)) {
    TAPE.with_borrow_mut(|tape| note(tape.phase().cached.get_or_insert_default()));
}

pub(crate) fn served(path: &[u8], assumed: bool) {
    TAPE.with_borrow_mut(|tape| tape.phase().served = Some((lossy(path), assumed)));
}

pub(crate) fn lossy(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes).into_owned()
}

/// A request head as it goes over the wire.
pub(crate) fn http1_head(raw: &[u8]) -> Value {
    let raw = lossy(raw);
    let mut lines = raw.split("\r\n");
    let mut line = lines.next().unwrap_or_default().split(' ');
    let (method, target) = (line.next(), line.next());
    let headers: Vec<(&str, &str)> = lines.filter_map(|line| line.split_once(": ")).collect();
    json!({ "method": method, "target": target, "headers": headers, "raw": raw })
}

/// A request on a stream, one field to a line, as `write_request_head` leaves it.
pub(crate) fn http2_head(written: &[u8]) -> Value {
    let fields: Vec<(String, String)> = lines(written)
        .map(|(name, value, _)| (lossy(name), lossy(value)))
        .collect();
    let pseudo = |name: &str| fields.iter().find(|(n, _)| n == name).map(|(_, v)| v.clone());
    let raw: String = fields.iter().map(|(n, v)| format!("{n}: {v}\r\n")).collect();
    let headers: Vec<(&str, &str)> = fields
        .iter()
        .filter(|(name, _)| !name.starts_with(':'))
        .map(|(name, value)| (&**name, &**value))
        .collect();
    json!({
        "method": pseudo(":method"), "target": pseudo(":path"), "headers": headers, "raw": raw,
    })
}

/// Header fields as `[name, value]` pairs.
pub(crate) fn pairs<'a>(fields: impl Iterator<Item = (&'a [u8], &'a [u8])>) -> Vec<Value> {
    fields
        .map(|(name, value)| json!([lossy(name), lossy(value)]))
        .collect()
}
