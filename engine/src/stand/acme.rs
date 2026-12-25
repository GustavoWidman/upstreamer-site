//! No certificate is being issued, so no challenge token is known.

use crate::exchange::Exchange;
use crate::msg::Status;
use crate::pipeline::Response;
use crate::runtime::CoreSnapshot;

pub(crate) fn http01(_: &CoreSnapshot, _: &mut Exchange) -> Result<Response, Status> {
    Err(Status::NOT_FOUND)
}
