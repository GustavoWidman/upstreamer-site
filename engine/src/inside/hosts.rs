//! Child of `plan::host`: the entries of a listener's host index.

use super::*;

/// Every pattern of the index with its site, in the order a lookup prefers them.
pub(crate) fn entries(index: &HostIndex) -> Vec<(HostPattern, SiteId)> {
    let exact = index.exact.iter();
    let suffixes = index.suffixes.iter();
    exact
        .map(|(name, site)| (HostPattern::Exact(name.clone()), *site))
        .chain(suffixes.map(|(suffix, site)| (HostPattern::Suffix(suffix.clone()), *site)))
        .chain(index.any.map(|site| (HostPattern::Any, site)))
        .collect()
}

/// The pattern that made `index` choose the site it does for `host`.
pub(crate) fn matched(index: &HostIndex, host: &[u8]) -> Option<HostPattern> {
    entries(index)
        .into_iter()
        .find(|entry| HostIndex::new([entry.clone()]).lookup(host).is_some())
        .map(|(pattern, _)| pattern)
}
