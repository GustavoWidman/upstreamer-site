//! The local `rustc-hash` hashes on every target what the published one hashes on a 64-bit
//! host, which is where upstreamer runs: a hash decides which origin a request goes to.

use std::hash::Hasher;

#[test]
fn both_crates_hash_alike() {
    let bytes: Vec<u8> = (0..=255u8).cycle().take(600).map(|b| b ^ 0x5a).collect();
    for seed in [0, 1, 0x0123_4567_89ab_cdef, usize::MAX] {
        for len in 0..bytes.len() {
            let mut ours = rustc_hash::FxHasher::with_seed(seed);
            let mut theirs = fxhash::FxHasher::with_seed(seed);
            ours.write(&bytes[..len]);
            theirs.write(&bytes[..len]);
            ours.write_u16(len as u16);
            theirs.write_u16(len as u16);
            ours.write_u8(1);
            theirs.write_u8(1);
            ours.write_usize(len);
            theirs.write_usize(len);
            assert_eq!(ours.finish(), theirs.finish(), "{len} bytes, seed {seed}");
        }
    }
}
