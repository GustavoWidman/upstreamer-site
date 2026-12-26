//! Bodies, of which only the length matters here.

use crate::files::FileBody;
use crate::proto::h1::codec::OutFraming;
use bytes::Bytes;
use std::marker::PhantomData;

pub(crate) enum Body {
    Empty,
    Bytes(Bytes),
    File(FileBody),
    /// An origin's answer, or a page of metrics: a length nobody knows.
    Unknown,
    Encoded,
}

impl Body {
    pub fn len(&self) -> Option<u64> {
        match self {
            Body::Empty => Some(0),
            Body::Bytes(bytes) => Some(bytes.len() as u64),
            Body::File(file) => Some(file.range.end - file.range.start),
            Body::Unknown | Body::Encoded => None,
        }
    }
}

/// The body of a traced request: only how its length was declared.
pub(crate) enum RequestBody<'a> {
    Empty,
    Sent {
        framing: OutFraming,
        replayable: bool,
        lent: PhantomData<&'a ()>,
    },
}

/// What a request body may carry under a `maxBody` limit. Without the bytes of a body, only a
/// length the client declared can be over it.
pub(crate) struct Allowance;

impl Allowance {
    pub fn admits(limit: Option<u64>, body: &RequestBody<'_>) -> bool {
        limit.is_none_or(|limit| body.len().is_none_or(|len| len <= limit))
    }
}

impl RequestBody<'_> {
    pub fn sent(framing: OutFraming, replayable: bool) -> RequestBody<'static> {
        RequestBody::Sent {
            framing,
            replayable,
            lent: PhantomData,
        }
    }

    /// The body's length, when the request declared one.
    pub fn len(&self) -> Option<u64> {
        match self.framing() {
            OutFraming::None => Some(0),
            OutFraming::Length(len) => Some(len),
            OutFraming::Chunked | OutFraming::ChunkedPassthrough => None,
        }
    }

    pub fn framing(&self) -> OutFraming {
        match self {
            RequestBody::Empty => OutFraming::None,
            RequestBody::Sent { framing, .. } => *framing,
        }
    }

    pub fn replayable(&self) -> bool {
        match self {
            RequestBody::Empty => true,
            RequestBody::Sent { replayable, .. } => *replayable,
        }
    }
}

/// The connection of a 101 answer. An origin that only stands in never sends one.
pub(crate) struct Upgrade;
