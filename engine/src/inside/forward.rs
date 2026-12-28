//! Child of `proxy`: upstreamer's `forward`, with origins that answer 200 with a blank head, or
//! refuse the connection when the visitor says they are down.

use super::*;
use crate::body::{Allowance, Body, UpstreamBody};
use crate::msg::ResponseHead;
use crate::plan::{BalancePlan, ProxyPlan};
use crate::play::tape;
use crate::proto::h1::client;

/// Writes the request as an origin gets it to the exchange's `out`.
pub(crate) fn write_head(ex: &mut Exchange, plan: &ProxyPlan, body: &RequestBody<'_>) {
    let upgrade = wants_upgrade(ex);
    let received = ex.req.fields.checkpoint();
    ex.req
        .fields
        .append_own(b"via", Known::Other, via(ex.req.version));
    client::write_request_head(ex, plan, body.framing(), upgrade);
    ex.req.fields.rollback(received);
}

pub(crate) async fn forward(
    core: &Core,
    snap: &CoreSnapshot,
    plan: &ProxyPlan,
    ex: &mut Exchange,
    body: RequestBody<'_>,
    interim: &mut Interim<'_>,
    resp: &mut Response,
) -> Result<(), ProxyError> {
    if !Allowance::admits(ex.pending.max_body, &body) {
        return Err(ProxyError::BodyTooLarge);
    }
    write_head(ex, plan, &body);
    let key = match plan.to {
        Target::Pool(id) => match &snap.plan.pools[usize::from(id.0)].balance {
            BalancePlan::Hash(key) => crate::route::key_text(key, ex),
            _ => None,
        },
        Target::Origin(_) => None,
    };
    tape::forwarded(plan.to, &ex.out, key);
    let up = &*snap.upstreams;
    let mut attempts = Attempts::new(plan.to);
    loop {
        let id = attempts.next(core, snap, ex)?;
        ex.origin = Some(id);
        let refused = core.down.contains(&id);
        tape::attempt(id, refused);
        let replay = replayable(ex, &body, interim);
        if refused {
            let error = ProxyError::Dial(io::ErrorKind::ConnectionRefused.into());
            if !attempts.retry(core, snap, replay, id, Err(&error)) {
                return Err(error);
            }
            attempts.keep(error);
            continue;
        }
        *resp = Response {
            head: ResponseHead::new(Status::OK),
            body: Body::Upstream(UpstreamBody::default()),
            upgrade: None,
            local: false,
            original: None,
        };
        if !attempts.retry(core, snap, replay, id, Ok(resp)) {
            return Ok(());
        }
    }
}
