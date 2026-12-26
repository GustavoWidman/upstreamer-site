//! Access logs and metrics of a finished request: neither is kept.

use crate::exchange::Exchange;
use crate::pipeline::Response;
use crate::plan::Observe;
use crate::proxy::ProxyError;

#[derive(Debug, Default)]
pub(crate) struct Upstream;

#[derive(Clone, Copy)]
pub(crate) struct Started;

pub(crate) fn start(_: &Observe, _: &mut Exchange) -> Started {
    Started
}

impl Started {
    pub fn checked(&mut self, _: &mut Exchange) {}
    pub fn upstream_started(&self, _: &mut Exchange) {}
    pub fn upstream_ended(&self, _: &mut Exchange, _: &Result<(), ProxyError>, _: &Response) {}
}
