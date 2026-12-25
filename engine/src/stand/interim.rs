//! 103 responses. No origin sends one here.

use std::marker::PhantomData;

pub(crate) struct Interim<'a>(PhantomData<&'a ()>);

impl Interim<'_> {
    pub fn none() -> Self {
        Interim(PhantomData)
    }
    pub fn sent(&self) -> u8 {
        0
    }
}
