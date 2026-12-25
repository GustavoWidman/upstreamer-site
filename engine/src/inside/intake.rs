//! Child of `proto`: a request as upstreamer's protocol drivers read it, from an HTTP/1.1 head
//! or from the fields of an HTTP/2 or HTTP/3 one.

use super::h1::codec::{self, Framing, OutFraming, Parsed};
use super::head::{HeadBuilder, Limits, Verdict, Wire};
use crate::body::RequestBody;
use crate::exchange::Exchange;
use crate::msg::Status;
use crate::plan::ServerParams;

pub(crate) enum Intake {
    Run(RequestBody<'static>),
    /// Answered with this status before any site is chosen.
    Refused(Status),
    /// A malformed HTTP/2 or HTTP/3 request: its stream is reset, without a response.
    Reset,
}

pub(crate) fn http1(head: &[u8], server: &ServerParams, ex: &mut Exchange) -> Intake {
    let limits = codec::Limits {
        max_head_bytes: server.max_head_bytes,
        max_header_fields: server.max_header_fields,
    };
    match codec::parse_request(head, &limits, &mut ex.req) {
        Ok(Parsed::Complete { framing, .. }) => Intake::Run(match framing {
            Framing::Length(n) => RequestBody::sent(OutFraming::Length(n), n == 0),
            Framing::Chunked => RequestBody::sent(OutFraming::ChunkedPassthrough, false),
            Framing::None | Framing::UntilClose => RequestBody::Empty,
        }),
        // The head this crate writes is whole, so bytes are missing only when it is too large.
        Ok(Parsed::Partial) => Intake::Refused(Status::HEADER_FIELDS_TOO_LARGE),
        Err(e) => Intake::Refused(e.status()),
    }
}

pub(crate) fn stream(
    http3: bool,
    fields: &[(Vec<u8>, Vec<u8>)],
    server: &ServerParams,
    ex: &mut Exchange,
) -> Intake {
    let (wire, size) = match http3 {
        true => (Wire::H3, server.max_head_bytes as usize),
        false => (Wire::H2, super::h2::max_header_list()),
    };
    let limits = Limits {
        fields: server.max_header_fields.into(),
        size,
    };
    let (mut stage, mut cookies) = (Vec::new(), Vec::new());
    let mut builder = HeadBuilder::new(&mut ex.req, &mut stage, &mut cookies, wire, limits);
    for (name, value) in fields {
        builder.field(name, value);
    }
    match builder.finish() {
        Verdict::Malformed => Intake::Reset,
        Verdict::Respond(status) => Intake::Refused(status),
        Verdict::Run { length } => {
            ex.req.fields.mark_parsed();
            Intake::Run(match length {
                None | Some(0) => RequestBody::Empty,
                Some(n) => RequestBody::sent(OutFraming::Length(n), false),
            })
        }
    }
}
