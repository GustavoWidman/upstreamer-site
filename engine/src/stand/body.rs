//! Bodies, of which only the length matters here.

use crate::cache::{Filling, Slices};
use crate::files::FileBody;
use crate::proto::h1::codec::{Framing, OutFraming};
use crate::runtime::Core;
use bytes::Bytes;
use std::io;
use std::marker::PhantomData;

pub(crate) enum Body {
    Empty,
    Bytes(Bytes),
    File(FileBody),
    Upstream(UpstreamBody),
    Cached(Bytes),
    /// An origin's answer that the response cache keeps.
    #[allow(dead_code)]
    Filling(Box<Filling>),
    /// Of a file in slices, of which an origin here never sends one.
    #[allow(dead_code)]
    Sliced(Box<Slices>),
    /// A page of metrics, whose length nobody knows.
    Unknown,
    Encoded,
}

/// The largest body written in one go.
pub(crate) const PIECE: usize = 64 * 1024;

/// The body of an origin's answer. Its length is the origin's to say, and unknown here.
#[derive(Default)]
pub(crate) struct UpstreamBody {
    pub track: Track,
}

#[derive(Default)]
pub(crate) struct Track;

impl Track {
    pub fn framing(&self) -> Framing {
        Framing::Chunked
    }
}

/// The buffers of a body whose pieces outlive the reading of it.
pub(crate) enum Lender {}

impl UpstreamBody {
    pub fn finish(self, _: &Core) {}
}

impl Body {
    /// No body here has bytes to read.
    pub async fn next_chunk(&mut self, _: &Core) -> io::Result<Option<Bytes>> {
        Ok(None)
    }

    pub async fn next_kept_chunk(
        &mut self,
        core: &Core,
        _: &mut Option<Box<Lender>>,
    ) -> io::Result<Option<Bytes>> {
        self.next_chunk(core).await
    }

    pub fn len(&self) -> Option<u64> {
        match self {
            Body::Empty => Some(0),
            Body::Bytes(bytes) => Some(bytes.len() as u64),
            Body::File(file) => Some(file.range.end - file.range.start),
            Body::Cached(bytes) => Some(bytes.len() as u64),
            Body::Sliced(slices) => Some(slices.len()),
            Body::Upstream(_) | Body::Filling(_) | Body::Unknown | Body::Encoded => None,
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

    /// The body of a request without content, for one of several attempts to forward it. It is
    /// framed as the client framed it.
    pub fn lend(&mut self) -> RequestBody<'_> {
        match self {
            RequestBody::Empty => RequestBody::Empty,
            RequestBody::Sent {
                framing,
                replayable,
                ..
            } => RequestBody::sent(*framing, *replayable),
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
