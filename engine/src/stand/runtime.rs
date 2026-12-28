//! One core that serves one request at a moment the visitor picks.

use crate::auth::logins::Remembered;
use crate::cache::CoreCache;
use crate::limit::Limiters;
use crate::metrics::Counters;
use crate::msg::Status;
use crate::plan::{OriginId, Plan};
use crate::runtime::RegexCaches;
use crate::stand::catalog::Catalog;
use crate::stand::pool::Pools;
use crate::upstream::Upstreams;
use std::cell::{Cell, RefCell};
use std::rc::Rc;
use std::sync::Arc;

pub(crate) struct Core {
    pub index: usize,
    pub regex: RefCell<RegexCaches>,
    pub catalog: RefCell<Catalog>,
    pub upstreams: Pools,
    pub clock: Clock,
    /// Origins that refuse connections.
    pub down: Vec<OriginId>,
    /// What auth servers answer, where that is not to let the request through.
    pub auth: Vec<(OriginId, Status)>,
    pub logins: RefCell<Remembered>,
    pub snapshot: Rc<CoreSnapshot>,
}

impl Core {
    /// What a task takes that outlives the request it came from. None starts here: see
    /// `Background`.
    pub fn shared(&self) -> Rc<Core> {
        unreachable!("nothing runs in the background")
    }

    /// The configuration of this moment. No reload changes it while a request runs.
    pub fn snapshot(&self) -> Rc<CoreSnapshot> {
        self.snapshot.clone()
    }
}

pub(crate) struct Clock {
    pub unix: Cell<i64>,
    pub mono: Cell<u32>,
}

pub(crate) struct CoreSnapshot {
    pub plan: Arc<Plan>,
    pub limits: Arc<Limiters>,
    pub upstreams: Arc<Upstreams>,
    pub cache: Option<Rc<CoreCache>>,
    pub metrics: Option<Counters>,
}

impl CoreSnapshot {
    /// As [`Core::shared`].
    pub fn shared(&self) -> Rc<CoreSnapshot> {
        unreachable!("nothing runs in the background")
    }
}

/// Time stands still: every bucket of a `limit` step is as full as it was at the start.
pub(crate) fn monotonic_nanos() -> u64 {
    1
}
