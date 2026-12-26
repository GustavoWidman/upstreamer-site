//! What happened to the request being traced, written down where it happens.

use crate::cache::policy::Freshness;
use crate::plan::{OriginId, Target};
use crate::play::json;
use serde_json::{Map, Value};
use std::cell::RefCell;

#[derive(Default)]
pub(crate) struct Tape {
    /// The steps the main route came to, then those of the error route.
    pub main: Phase,
    pub error: Phase,
    in_error: bool,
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
    pub head: Vec<u8>,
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

pub(crate) fn forwarded(to: Target, head: &[u8], key: Option<String>) {
    TAPE.with_borrow_mut(|tape| {
        tape.phase().forward = Some(Forward {
            to,
            head: head.to_vec(),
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

pub(crate) fn cached(note: impl FnOnce(&mut Cached)) {
    TAPE.with_borrow_mut(|tape| note(tape.phase().cached.get_or_insert_default()));
}

pub(crate) fn served(path: &[u8], assumed: bool) {
    TAPE.with_borrow_mut(|tape| tape.phase().served = Some((lossy(path), assumed)));
}

pub(crate) fn lossy(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes).into_owned()
}

/// Header fields as `[name, value]` pairs.
pub(crate) fn pairs<'a>(fields: impl Iterator<Item = (&'a [u8], &'a [u8])>) -> Vec<Value> {
    fields
        .map(|(name, value)| json!([lossy(name), lossy(value)]))
        .collect()
}
