//! The store of the response cache, as the first request finds it: empty. What the request looks
//! up, stores and removes is written on the tape. There is no stored response, by its type, so
//! what upstreamer does with one is compiled to nothing.

use crate::cache::policy::Freshness;
use crate::play::tape;
use std::convert::Infallible;
use std::hash::{BuildHasherDefault, DefaultHasher};
use std::io;
use std::marker::PhantomData;
use std::ops::Add;
use std::rc::Rc;
use std::sync::Arc;
use std::time::Duration;

/// Hashes without a seed: one config and one request always give one trace.
pub(crate) type RandomState = BuildHasherDefault<DefaultHasher>;

pub(crate) struct Store<M>(PhantomData<M>);

impl Store<Freshness> {
    /// The smallest budget a store works with.
    pub const MIN_BUDGET: usize = 8 * 1024 * 1024;

    pub fn new(_: usize) -> io::Result<Arc<Self>> {
        Ok(Arc::new(Store(PhantomData)))
    }

    pub fn invalidate(&self, uri: u64) {
        tape::cached(|cached| cached.invalidates = Some(uri));
    }

    pub fn remove(&self, object: &Object<Freshness>) {
        match object.0 {}
    }

    /// No other request is on its way, so each one leads.
    pub fn fill(
        &self,
        _: u64,
        _: &[u8],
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
        stale: &Object<Freshness>,
        _: impl Fn(&[u8], &Freshness) -> bool,
    ) -> Role<Freshness> {
        match stale.0 {}
    }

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

    pub fn body(&self) -> bytes::Bytes {
        match self.0 {}
    }
}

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
    pub fn head(&mut self, _: &[u8], freshness: Freshness, _: Option<usize>) -> bool {
        tape::cached(|cached| cached.stored = Some(freshness));
        true
    }

    pub fn publish(self, _: impl Fn(&[u8], &Freshness) -> bool) -> bool {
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
}

impl Add<Duration> for Instant {
    type Output = Instant;

    fn add(self, _: Duration) -> Instant {
        self
    }
}
