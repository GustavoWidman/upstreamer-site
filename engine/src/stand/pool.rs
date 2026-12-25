//! What balancing reads of a core's connections: requests in flight (none, but for the traced
//! one) and failures in a row, for origins of one table.

use crate::plan::{OriginId, PoolId};
use crate::upstream::Epoch;
use crate::upstream::balance::PoolLocal;
use std::cell::{Cell, RefCell, RefMut};
use std::rc::Rc;

#[derive(Default)]
pub(crate) struct OriginLocal {
    pub fails: Cell<u8>,
}

#[derive(Default)]
pub(crate) struct Pools {
    origins: RefCell<Vec<Rc<OriginLocal>>>,
    pools: RefCell<Vec<PoolLocal>>,
}

impl Pools {
    pub fn in_flight(&self, _: OriginId, _: Epoch) -> u32 {
        0
    }

    pub fn local(&self, id: OriginId, _: Epoch) -> Option<Rc<OriginLocal>> {
        let mut origins = self.origins.borrow_mut();
        let index = usize::from(id.0);
        if origins.len() <= index {
            origins.resize_with(index + 1, Rc::default);
        }
        Some(origins[index].clone())
    }

    /// A pool's cursor starts at its first origin, where the program starts at a random one:
    /// one config and one request always give one trace.
    pub fn pool(&self, id: PoolId) -> RefMut<'_, PoolLocal> {
        let mut pools = self.pools.borrow_mut();
        let index = usize::from(id.0);
        if pools.len() <= index {
            pools.resize_with(index + 1, || PoolLocal {
                cursor: Cell::new(0),
                rng: Cell::new(1),
            });
        }
        RefMut::map(pools, |pools| &mut pools[index])
    }
}
