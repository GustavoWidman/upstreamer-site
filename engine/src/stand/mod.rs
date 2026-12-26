//! Stand-ins for the ends of upstreamer that touch the world: connections, files, clocks and
//! counters. Each has the names and signatures upstreamer's modules use, and nothing else.

pub(crate) mod acme;
pub(crate) mod aws_lc_rs;
pub(crate) mod body;
pub(crate) mod catalog;
pub(crate) mod descriptors;
pub(crate) mod interim;
pub(crate) mod log;
pub(crate) mod logins;
pub(crate) mod metrics;
pub(crate) mod observe;
pub(crate) mod pool;
pub(crate) mod runtime;
pub(crate) mod store;
pub(crate) mod tokio;
