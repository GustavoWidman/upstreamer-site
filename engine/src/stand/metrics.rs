//! The `metrics` step's answer, without the counters behind it.

use crate::exchange::{AuthResult, Exchange};
use crate::metrics::render::CONTENT_TYPE;
use crate::msg::{Known, Status};
use crate::pipeline::Response;
use crate::plan::{OriginId, RouteSlot};
use crate::runtime::{Core, CoreSnapshot};
use crate::stand::body::Body;

pub(crate) struct Counters;

impl Counters {
    pub fn retried(&self, _: OriginId) {}
    pub fn checked(&self, _: RouteSlot, _: AuthResult) {}
}

pub(crate) fn serve(_: &Core, _: &CoreSnapshot, ex: &mut Exchange) -> Response {
    let mut head = ex.response_head(Status::OK);
    head.fields
        .append_known(Known::ContentType, CONTENT_TYPE.as_bytes());
    Response {
        head,
        body: Body::Unknown,
        upgrade: None,
        local: true,
        original: None,
    }
}
