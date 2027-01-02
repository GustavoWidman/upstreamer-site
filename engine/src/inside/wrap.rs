//! Child of `encode`: what compressing a response does to its head, without the compressor.

use super::*;

pub(crate) fn wrap(
    encoding: Encoding,
    _: u8,
    body: Body,
    head: &mut ResponseHead,
    _: bool,
) -> Body {
    if !encoding.dynamic() {
        return body;
    }
    encoded_head(encoding, head);
    Body::Encoded
}
