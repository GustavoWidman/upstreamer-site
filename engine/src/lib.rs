//! upstreamer's config compiler and router, taken from its source, behind three functions that
//! speak JSON: [`inspect`] says what a config means, [`trace`] what happens to a request under
//! it, [`convert`] rewrites it in the other syntax.
//!
//! The modules at the crate root are upstreamer's own (`build.rs` says which parts). [`stand`]
//! answers where the program would reach a network or a disk, `inside` holds the few functions
//! that need upstreamer's private items, and [`play`] turns the results into JSON.

include!(concat!(env!("OUT_DIR"), "/upstreamer.rs"));

use stand::{body, descriptors, interim, log, observe};

/// The names `upstreamer::convert` has, which the command line program calls.
mod convert {
    pub(crate) use crate::config::toml::{json_to_toml, toml_to_json};
}

mod play;
mod stand;
#[cfg(target_arch = "wasm32")]
mod wasm;

pub use library::{CheckInput, CheckReport, ExpectedPorts};
pub use play::{convert, inspect, trace};

/// The release of upstreamer this crate was built from.
pub const UPSTREAMER_VERSION: &str = env!("UPSTREAMER_VERSION");
