//! The store of the response cache, as the first request finds it: empty. What the request looks
//! up, stores and removes is written on the tape. There is no stored response, by its type, so
//! what upstreamer does with one is compiled to nothing. One on disk is no different: the first
//! request finds its directory empty.

use crate::body::Body;
use crate::cache::CoreCache;
use crate::cache::policy::Freshness;
use crate::cache::purge::with_one_host;
use crate::encode::Encoding;
use crate::play::tape;
use crate::runtime::Core;
use std::convert::Infallible;
use std::hash::{DefaultHasher, Hasher};
use std::io;
use std::marker::PhantomData;
use std::ops::Add;
use std::path::PathBuf;
use std::rc::Rc;
use std::sync::Arc;
use std::time::Duration;

/// What a store on disk is made from.
#[allow(dead_code)]
pub(crate) struct OnDisk {
    pub dir: PathBuf,
    pub size: u64,
    pub files: usize,
    pub memory: u64,
    pub token: Option<Token>,
}

/// What the process before this one leaves of its cache. There was none, so all of it is missing.
#[derive(Default)]
pub(crate) struct Left {
    pub token: Option<Token>,
    pub stream: Option<UnixStream>,
    pub ear: Option<Arc<Ear>>,
}

/// What an upgrade hands over to find the store by.
pub(crate) enum Token {}

/// Where the process before this one sends what it has.
pub(crate) enum UnixStream {}

/// Hears what the process before this one says.
pub(crate) struct Ear;

impl Ear {
    pub fn new() -> Arc<Ear> {
        Arc::new(Ear)
    }

    pub fn has_ended(&self) -> bool {
        true
    }
}

/// A store's end of that.
pub(crate) struct Inbound;

impl Inbound {
    pub fn new(_: &Arc<Ear>, _: bool) -> Inbound {
        Inbound
    }
}

/// What a store writes of a response for another process, which none here has.
#[allow(dead_code)]
pub(crate) trait Meta: Sized {
    const LEN: usize;
    fn write(&self, out: &mut Vec<u8>);
    fn read(bytes: &[u8]) -> Option<Self>;
    fn variant(head: &[u8]) -> Option<&[u8]>;
    fn travels(key: &[u8]) -> bool;
}

pub(crate) struct Store<M>(PhantomData<M>);

impl Store<Freshness> {
    /// The smallest budget a store works with.
    pub const MIN_BUDGET: u64 = 8 * 1024 * 1024;

    pub fn new(_: u64, _: Option<Inbound>) -> io::Result<Arc<Self>> {
        Ok(Arc::new(Store(PhantomData)))
    }

    pub fn on_disk(_: OnDisk, _: Option<Inbound>) -> io::Result<Arc<Self>> {
        Ok(Arc::new(Store(PhantomData)))
    }

    pub fn resize(&self, _: u64) {}

    /// Without a seed: one config and one request always give one trace.
    pub fn hash(&self, url: &[u8]) -> u64 {
        let mut hasher = DefaultHasher::new();
        hasher.write(&with_one_host(url));
        hasher.finish()
    }

    pub fn changed(&self, url: &[u8]) {
        let uri = self.hash(url);
        tape::cached(|cached| cached.invalidates = Some(uri));
    }

    pub fn remove(&self, object: &Object<Freshness>) {
        match object.0 {}
    }

    /// No process has taken over from this one.
    pub fn tell(&self, _: &[u8]) {}

    pub fn withdraw(&self, _: u64, _: u64) {}

    /// No other request is on its way, so each one leads.
    pub fn fill(
        &self,
        _: u64,
        _: &[u8],
        _: usize,
        _: Option<&Object<Freshness>>,
        _: impl Fn(&[u8], &Freshness) -> bool,
        _: impl Fn(&[u8], &Freshness) -> bool,
    ) -> Role<Freshness> {
        Role::Lead(FillGuard(PhantomData))
    }

    pub fn validate(
        &self,
        _: u64,
        _: &[u8],
        _: usize,
        stale: &Object<Freshness>,
        _: impl Fn(&[u8], &Freshness) -> bool,
    ) -> Role<Freshness> {
        match stale.0 {}
    }

    pub fn mark(&self, _: u64, _: &[u8]) {}

    pub fn marked(&self, _: u64, _: &[u8]) -> bool {
        false
    }
}

/// A core's view of the store.
pub(crate) struct Local<M>(PhantomData<M>);

impl Local<Freshness> {
    pub fn new(_: Arc<Store<Freshness>>) -> Self {
        Local(PhantomData)
    }

    pub fn lookup(
        &self,
        uri: u64,
        key: &[u8],
        _: impl Fn(&[u8], &Freshness) -> bool,
    ) -> Option<Rc<Object<Freshness>>> {
        tape::cached(|cached| cached.asked = Some((uri, key.to_vec())));
        None
    }

    pub fn read(&self, object: &Object<Freshness>) -> bool {
        match object.0 {}
    }
}

/// A stored response, of which there is none.
pub(crate) struct Object<M>(Infallible, PhantomData<M>);

impl Object<Freshness> {
    pub fn head(&self) -> &[u8] {
        match self.0 {}
    }

    pub fn meta(&self) -> &Freshness {
        match self.0 {}
    }

    pub fn body_len(&self) -> usize {
        match self.0 {}
    }

    pub fn version(&self) -> u64 {
        match self.0 {}
    }

    pub fn body(&self) -> Stored {
        match self.0 {}
    }
}

/// The stored response that `encode` keeps a compressed copy beside.
#[allow(dead_code)]
pub(crate) struct Original {
    pub object: Rc<Object<Freshness>>,
    pub cache: Rc<CoreCache>,
    pub core: Rc<Core>,
}

impl Original {
    pub fn compressed(&self, _: Encoding, _: u8, _: &Body) -> Option<Body> {
        match self.object.0 {}
    }
}

/// The body of a stored response. Upstreamer's code has an arm for each.
#[allow(dead_code)]
pub(crate) enum Stored {
    Bytes(bytes::Bytes),
    File(Reading, u64),
}

/// The file that a stored body is sent from.
pub(crate) enum Reading {}

/// What `fill` answers. Upstreamer's code has an arm for each.
#[allow(dead_code)]
pub(crate) enum Role<M> {
    Lead(FillGuard<M>),
    Follow(Follow<M>),
    Alone,
    Again,
}

/// The wait for another request's response, which never happens.
pub(crate) struct Follow<M>(Infallible, PhantomData<M>);

impl Follow<Freshness> {
    pub fn head_known(&self) -> bool {
        match self.0 {}
    }

    pub async fn wait(self, _: Instant, _: impl Fn(&[u8], &Freshness) -> bool) -> Ended {
        match self.0 {}
    }
}

#[allow(dead_code)]
pub(crate) enum Ended {
    Again,
    Alone,
    Declined,
    Failed,
}

/// The response on its way into the store.
pub(crate) struct FillGuard<M>(PhantomData<M>);

impl FillGuard<Freshness> {
    /// Each is the first fill of its store.
    pub fn version(&self) -> u64 {
        1
    }

    /// What a purge would know the response by. None comes while a request is traced.
    pub fn asked(&self, _: Vec<u8>) {}

    pub fn head(&mut self, _: &[u8], freshness: Freshness, _: Option<usize>) -> bool {
        tape::cached(|cached| cached.stored = Some(freshness));
        true
    }

    pub fn push(&mut self, _: &[u8]) -> bool {
        true
    }

    pub fn publish(self, _: impl Fn(&[u8], &Freshness) -> bool + Send + 'static) -> bool {
        true
    }

    pub fn freshen(
        self,
        stale: &Object<Freshness>,
        _: &[u8],
        _: Freshness,
        _: impl Fn(&[u8], &Freshness) -> bool,
    ) -> bool {
        match stale.0 {}
    }

    /// Nothing older is stored, and no process before this one sends any.
    pub fn outdate(&self) {}

    pub fn fail(self) {}
    pub fn refuse(self) {}
    pub fn decline(self) {}
}

/// A moment to wait until, which no request here does.
#[derive(Clone, Copy)]
pub(crate) struct Instant;

impl Instant {
    pub fn now() -> Instant {
        Instant
    }

    pub fn elapsed(&self) -> Duration {
        Duration::ZERO
    }
}

impl Add<Duration> for Instant {
    type Output = Instant;

    fn add(self, _: Duration) -> Instant {
        self
    }
}
