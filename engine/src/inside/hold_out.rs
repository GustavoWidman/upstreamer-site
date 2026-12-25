//! Child of `upstream::health`: an origin that has been down for a while.

use super::*;

/// Puts an origin in the state its checks leave it in once it stopped answering: failing its
/// probe when it has one, else ejected by the passive checks of a pool.
pub(crate) fn hold_out(origin: &Origin, passive: Option<&PassivePlan>, now: u32) {
    if origin.spec.probe.is_some() {
        origin.health.set_probe(true);
    } else if let Some(passive) = passive {
        origin.health.eject(now, passive.cooldown);
    }
}
