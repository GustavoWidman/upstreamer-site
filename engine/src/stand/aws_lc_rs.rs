//! The one digest upstreamer's compiler takes, which tells cached steps apart. The steps of one
//! config are few, so a hash that no one tries to collide does.

pub(crate) mod digest {
    use std::hash::{DefaultHasher, Hasher};

    pub(crate) struct Algorithm;
    pub(crate) static SHA256: Algorithm = Algorithm;

    pub(crate) fn digest(_: &Algorithm, text: &[u8]) -> [u8; 32] {
        let mut out = [0; 32];
        let mut hasher = DefaultHasher::new();
        hasher.write(text);
        out[..8].copy_from_slice(&hasher.finish().to_le_bytes());
        out
    }
}
