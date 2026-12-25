//! The hash of the `rustc-hash` crate as a 64-bit host computes it, on every target.
//!
//! The published crate hashes with `usize` words, so wasm32 gets other values than the servers
//! upstreamer runs on. upstreamer places a consistent-hash key on an origin with this hash: with
//! the 32-bit values the playground would name another origin than the program does.

use std::collections::{HashMap, HashSet};
use std::hash::{BuildHasher, Hasher};

pub type FxHashMap<K, V> = HashMap<K, V, FxBuildHasher>;
pub type FxHashSet<V> = HashSet<V, FxBuildHasher>;

const K: u64 = 0xf135_7aea_2e62_a9c5;

#[derive(Clone, Default)]
pub struct FxHasher {
    hash: u64,
}

impl FxHasher {
    pub const fn with_seed(seed: usize) -> FxHasher {
        FxHasher { hash: seed as u64 }
    }

    fn add(&mut self, word: u64) {
        self.hash = self.hash.wrapping_add(word).wrapping_mul(K);
    }
}

impl Hasher for FxHasher {
    fn write(&mut self, bytes: &[u8]) {
        self.add(hash_bytes(bytes));
    }
    fn write_u8(&mut self, i: u8) {
        self.add(u64::from(i));
    }
    fn write_u16(&mut self, i: u16) {
        self.add(u64::from(i));
    }
    fn write_u32(&mut self, i: u32) {
        self.add(u64::from(i));
    }
    fn write_u64(&mut self, i: u64) {
        self.add(i);
    }
    fn write_u128(&mut self, i: u128) {
        self.add(i as u64);
        self.add((i >> 64) as u64);
    }
    fn write_usize(&mut self, i: usize) {
        self.add(i as u64);
    }
    /// Sign-extended: the default goes through a 32-bit `usize` on wasm32.
    fn write_isize(&mut self, i: isize) {
        self.add(i as i64 as u64);
    }
    fn finish(&self) -> u64 {
        self.hash.rotate_left(26)
    }
}

#[derive(Copy, Clone, Default)]
pub struct FxBuildHasher;

impl BuildHasher for FxBuildHasher {
    type Hasher = FxHasher;
    fn build_hasher(&self) -> FxHasher {
        FxHasher::default()
    }
}

fn multiply_mix(x: u64, y: u64) -> u64 {
    let full = u128::from(x) * u128::from(y);
    full as u64 ^ (full >> 64) as u64
}

fn word(bytes: &[u8]) -> u64 {
    bytes
        .iter()
        .rev()
        .fold(0, |word, &b| word << 8 | u64::from(b))
}

fn hash_bytes(bytes: &[u8]) -> u64 {
    let len = bytes.len();
    let mut s0 = 0x243f_6a88_85a3_08d3u64;
    let mut s1 = 0x1319_8a2e_0370_7344u64;
    if len <= 16 {
        if len >= 8 {
            s0 ^= word(&bytes[..8]);
            s1 ^= word(&bytes[len - 8..]);
        } else if len >= 4 {
            s0 ^= word(&bytes[..4]);
            s1 ^= word(&bytes[len - 4..]);
        } else if len > 0 {
            s0 ^= u64::from(bytes[0]);
            s1 ^= u64::from(bytes[len - 1]) << 8 | u64::from(bytes[len / 2]);
        }
    } else {
        for chunk in bytes[..len - 1].as_chunks::<16>().0 {
            let mixed = multiply_mix(
                s0 ^ word(&chunk[..8]),
                0xa409_3822_299f_31d0 ^ word(&chunk[8..]),
            );
            s0 = s1;
            s1 = mixed;
        }
        let suffix = &bytes[len - 16..];
        s0 ^= word(&suffix[..8]);
        s1 ^= word(&suffix[8..]);
    }
    multiply_mix(s0, s1) ^ len as u64
}
