//! What the response cache makes of a request, in words. The verdicts are upstreamer's own
//! policy's; the words for them are here.

use super::tape::Cached;
use crate::cache::policy::{
    self, AcceptEncoding, Arrival, Asked, Class, Defaults, Forwarded, Freshness, Storable,
};
use crate::exchange::Exchange;
use crate::msg::{Known, Method, ResponseHead, Status};
use crate::plan::CachePlan;
use crate::play::json;
use serde_json::Value;
use std::hash::{DefaultHasher, Hasher};

/// The status and the lifetime of the origins here: a 200 that says nothing about one.
const ANSWER: Status = Status::OK;

/// `answered`: an origin did.
pub(super) fn outcome(
    rules: &CachePlan,
    ex: &Exchange,
    has_body: bool,
    cached: Option<&Cached>,
    answered: bool,
) -> Value {
    let stored = cached.is_some_and(|cached| cached.stored.is_some());
    let fresh = kept(rules);
    let class = policy::classify(&ex.req, has_body);
    let asked = match class {
        Class::NotHandled(_) => None,
        Class::Handled(asked) => Some(Asked {
            store: asked.store && (!asked.range || rules.slice.is_some()),
            cookie: asked.cookie && rules.cookies,
            ..asked
        }),
    };
    let reason = match (class, asked) {
        _ if stored => None,
        (Class::NotHandled(why), _) => Some(passed_by(why, ex)),
        _ if !answered => Some("no origin answered, and nothing is stored yet"),
        (_, asked) => Some(match fresh {
            None => without_lifetime(rules),
            Some(_) => not_stored(rules, asked, ex),
        }),
    };
    let looked_up = cached.and_then(|cached| cached.asked.as_ref());
    json!({
        "result": ex.cache.map(|result| result.name()),
        "key": looked_up.map(|(_, key)| hex(hash(key))),
        "url": looked_up.map(|(url, _)| hex(*url)),
        "stored": stored,
        "reason": reason,
        "answered": asked.zip(fresh).is_some_and(|(asked, fresh)| fresh.shared_with(asked)),
        "fresh": fresh.map(|fresh| json!({
            "ttl": fresh.lifetime,
            "staleWhileRevalidate": fresh.stale_while_revalidate,
            "staleIfError": fresh.stale_if_error,
        })),
    })
}

/// How long the step keeps an origin's answer to a request that asks nothing special.
fn kept(rules: &CachePlan) -> Option<Freshness> {
    let asked = Asked {
        store: true,
        range: false,
        authorization: false,
        cookie: false,
    };
    let defaults = Defaults {
        ttl: ttl(rules),
        stale_while_revalidate: rules.stale_while_revalidate,
        stale_if_error: rules.stale_if_error,
    };
    let arrival = Arrival {
        requested: 0,
        received: 0,
        delay: 0,
        until_close: false,
    };
    match policy::storable(asked, &ResponseHead::new(ANSWER), &defaults, arrival) {
        Storable::Yes(freshness) => Some(freshness),
        Storable::No { .. } => None,
    }
}

fn ttl(rules: &CachePlan) -> Option<u32> {
    let of_status = rules.ttl.iter().find(|(code, _)| *code == ANSWER.code());
    of_status.map(|(_, seconds)| *seconds)
}

fn without_lifetime(rules: &CachePlan) -> &'static str {
    match ttl(rules) {
        Some(_) => "`ttl` is 0, so the response is stale when it arrives",
        None if rules.ttl.is_empty() => {
            "the origin does not say how long the response is fresh, and there is no `ttl`"
        }
        None => "the origin does not say how long the response is fresh, and `ttl` has no 200",
    }
}

/// Why `policy::classify` leaves a request to the origin.
fn passed_by(why: Forwarded, ex: &Exchange) -> &'static str {
    let has = |tag| ex.req.fields.get(tag).is_some();
    match why {
        Forwarded::Method => "only GET and HEAD are answered from the cache",
        _ if has(Known::Upgrade) => "a request with Upgrade goes to the origin",
        _ if has(Known::IfMatch) => "If-Match is for the origin to judge",
        _ if has(Known::IfUnmodifiedSince) => "If-Unmodified-Since is for the origin to judge",
        _ => "a request with a body goes to the origin",
    }
}

/// Why the response to this request is not stored, where that to another is.
fn not_stored(rules: &CachePlan, asked: Option<Asked>, ex: &Exchange) -> &'static str {
    let fields = &ex.req.fields;
    match asked {
        Some(asked) if asked.cookie => "`ttl` does not cover a request with a cookie",
        Some(asked) if asked.authorization => "`ttl` does not cover a request with Authorization",
        _ if ex.req.method == Method::Head => "the response to HEAD has no body to store",
        Some(asked) if asked.range && rules.slice.is_none() => {
            "the response to a Range is not stored without a `slice`"
        }
        Some(asked) if !asked.store => "the request says no-store",
        _ if AcceptEncoding::of(fields).is_some_and(|ae| !ae.stands_for_the_original()) => {
            "the request accepts no encoding that upstreamer knows"
        }
        _ => "the response is not stored",
    }
}

fn hash(bytes: &[u8]) -> u64 {
    let mut hasher = DefaultHasher::new();
    hasher.write(bytes);
    hasher.finish()
}

pub(super) fn hex(hash: u64) -> String {
    format!("{hash:016x}")
}
