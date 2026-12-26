//! Child of `cache::copy`: a body that is kept as it passes. Nobody reads it here, so the copy
//! is stored at once.

use super::*;
use crate::body::UpstreamBody;

pub(crate) struct Filling {
    pub body: UpstreamBody,
}

impl Filling {
    pub(in crate::cache) fn new(body: UpstreamBody, copy: Copy) -> Filling {
        copy.publish();
        Filling { body }
    }
}
