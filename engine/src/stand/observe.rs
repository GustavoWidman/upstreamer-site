//! Access logs and metrics of a finished request: neither is kept.

use crate::exchange::Exchange;
use crate::metrics::Cause;
use crate::msg::Status;
use crate::plan::Observe;

#[derive(Debug, Default)]
pub(crate) struct Upstream;

pub(crate) struct Started;

pub(crate) fn start(_: &Observe, _: &mut Exchange) -> Started {
    Started
}

impl Started {
    pub fn upstream_started(&self, _: &mut Exchange) {}
    pub fn upstream_answered(&self, _: &mut Exchange, _: Result<Status, Cause>) {}
}
