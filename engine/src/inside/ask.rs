//! Child of `auth::forward`: the auth server's end of a check. The visitor chooses its status, and what
//! else its answer holds is made up here.

use super::*;
use crate::auth::folded;
use crate::msg::Status;
use crate::plan::{Action, Check, ProxyPlan, Target};
use crate::play::tape::{self, lossy};
use std::io;

/// Where a redirect sends the client to log in.
const LOGIN: &[u8] = b"https://login.example/";
const CHALLENGE: &[u8] = b"Basic realm=\"login\"";

/// In place of `crate::proxy`, whose `forward` sends the request of a check.
pub(crate) mod proxy {
    use super::*;

    pub(crate) async fn forward(
        core: &Core,
        snap: &CoreSnapshot,
        plan: &ProxyPlan,
        ask: &mut Exchange,
        body: RequestBody<'_>,
        _: &mut Interim<'_>,
        resp: &mut Response,
    ) -> Result<(), ProxyError> {
        let sent = crate::proxy::sent_head(ask, plan, &body);
        let Target::Origin(server) = plan.to else {
            unreachable!("an auth step names one server");
        };
        if core.down.contains(&server) {
            let error = ProxyError::Dial(io::ErrorKind::ConnectionRefused.into());
            tape::asked(server, sent, None, error.status(), Vec::new());
            return Err(error);
        }
        let told = core.auth.iter().find(|(id, _)| *id == server);
        let status = told.map_or(Status::OK, |(_, status)| *status);
        let head = answer(step(snap, plan), status);
        let copies = match status.code() {
            200..=299 => copied(step(snap, plan), &head),
            _ => Vec::new(),
        };
        tape::asked(server, sent, Some(&head), status, copies);
        *resp = Response {
            head,
            body: Body::Empty,
            upgrade: None,
            local: false,
            original: None,
        };
        Ok(())
    }
}

/// The step that asks with `proxy`.
fn step<'p>(snap: &'p CoreSnapshot, proxy: &ProxyPlan) -> &'p ForwardPlan {
    let steps = crate::play::steps(&snap.plan);
    let mut found = steps.values().filter_map(|step| match &step.action {
        Action::Auth(auth) => match &auth.check {
            Check::Forward(plan) if std::ptr::eq(&plan.proxy, proxy) => Some(plan),
            _ => None,
        },
        _ => None,
    });
    found.next().expect("a check belongs to a step of the plan")
}

/// An answer with this status, and with every field the step wants when it lets the request
/// through.
fn answer(step: &ForwardPlan, status: Status) -> ResponseHead {
    let mut head = ResponseHead::new(status);
    match status.code() {
        200..=299 => {
            for name in step.copies.iter().map(|copy| &copy.from).chain(&step.user) {
                let about_the_message = name.tag.framing() || name.tag.hop_by_hop();
                if !about_the_message && head.fields.values(name).next().is_none() {
                    head.fields.append(name, made_up(&name.name));
                }
            }
        }
        300..=399 => head.fields.push(b"location", LOGIN),
        401 => head.fields.push(b"www-authenticate", CHALLENGE),
        _ => {}
    }
    head
}

/// What an auth server could say in the field `name`.
fn made_up(name: &[u8]) -> &'static [u8] {
    let name = folded(name);
    let has = |word: &[u8]| name.windows(word.len()).any(|part| part == word);
    match () {
        _ if has(b"mail") => b"ada@example.com",
        _ if has(b"group") => b"admins",
        _ if has(b"authorization") => b"Bearer made-up",
        _ if has(b"user") => b"ada",
        _ if has(b"name") => b"Ada",
        _ => b"made-up",
    }
}

/// The fields a request goes on with, as `check` copies them.
fn copied(step: &ForwardPlan, answer: &ResponseHead) -> Vec<(String, Option<String>)> {
    let value = |copy: &crate::plan::CopyPlan| answer.fields.values(&copy.from).next().map(lossy);
    let copies = step.copies.iter();
    copies
        .map(|copy| (lossy(&copy.to.name), value(copy)))
        .collect()
}
