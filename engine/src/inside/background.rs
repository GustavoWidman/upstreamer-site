//! Child of `cache::answer`: the requests that no client waits for. A traced request starts
//! none: one asks for a response again that is stale, and nothing is stored before the first.

use super::*;
use crate::body::Lender;

pub(crate) enum Background {}

impl Background {
    pub(super) fn enter() -> Option<Background> {
        None
    }

    pub(super) fn run(self, _: impl Future<Output = ()> + 'static) {
        match self {}
    }
}

pub(super) async fn read_to_end(_: &Core, _: Body, _: Option<Box<Lender>>) {}

/// Ends a body that no client reads. What is kept of it is stored already.
pub(in crate::cache) fn abandon(_: &Core, _: Body, _: Option<Box<Lender>>) {}
