//! The files a visitor says exist, for the file server and the `file` and `tryFiles` matchers.
//!
//! With no list, matchers find nothing and the file server finds whatever is asked for: a trace
//! then shows which file would be read, and [`Catalog::served`] says that it was assumed.

use crate::encode::Encoding;
use crate::files::negotiate::content_type;
use crate::play::tape;
use bytes::Bytes;
use std::collections::BTreeSet;
use std::rc::Rc;

/// The entity tag of every file. A trace leaves it out: the real one depends on the file.
pub(crate) const ETAG: &[u8] = b"\"playground\"";

/// Long enough for an `encode` step to compress it.
static CONTENT: [u8; 4096] = [b' '; 4096];

#[derive(Clone)]
pub(crate) enum Node {
    Missing,
    Dir,
    File(Rc<FileEntry>),
}

pub(crate) struct FileEntry {
    pub identity: Content,
    pub variants: [Option<Content>; 3],
    pub last_modified: Option<[u8; 29]>,
    pub mtime: i64,
    pub content_type: &'static str,
}

impl FileEntry {
    pub fn content(&self, encoding: Option<Encoding>) -> Option<&Content> {
        match encoding {
            None => Some(&self.identity),
            Some(e) => self.variants[e as usize].as_ref(),
        }
    }
}

pub(crate) struct Content {
    pub len: u64,
    pub data: Data,
    pub etag: Box<[u8]>,
}

impl Content {
    fn stand_in() -> Content {
        Content {
            len: CONTENT.len() as u64,
            data: Data::Small(Bytes::from_static(&CONTENT)),
            etag: ETAG.into(),
        }
    }
}

pub(crate) enum Data {
    Small(Bytes),
    #[allow(dead_code)]
    Open(Rc<std::fs::File>),
}

pub(crate) struct Want {
    encodings: Vec<Encoding>,
}

impl Want {
    pub fn new(encodings: &[Encoding], _: Option<&[u8]>) -> Want {
        Want {
            encodings: encodings.to_vec(),
        }
    }
}

#[derive(Default)]
pub(crate) struct Catalog {
    files: Option<BTreeSet<Vec<u8>>>,
}

impl Catalog {
    pub fn of(files: Option<&[String]>) -> Catalog {
        Catalog {
            files: files.map(|files| {
                files
                    .iter()
                    .filter_map(|file| key(file.as_bytes(), &[]))
                    .collect()
            }),
        }
    }

    pub fn probe(&mut self, root: &[u8], rel: &[u8]) -> bool {
        let Some(files) = &self.files else {
            return false;
        };
        match key(root, &[rel]) {
            None => false,
            Some(key) => match rel.ends_with(b"/") {
                true => is_dir(files, &key),
                false => files.contains(&key),
            },
        }
    }

    pub fn lookup(&mut self, root: &[u8], rel: &[&[u8]], want: &Want) -> Node {
        let Some(key) = key(root, rel) else {
            return Node::Missing;
        };
        let exists = |key: &[u8]| self.files.as_ref().is_none_or(|files| files.contains(key));
        let is_dir = match &self.files {
            Some(files) => is_dir(files, &key),
            None => matches!(rel, [path] if path.ends_with(b"/")),
        };
        if is_dir {
            return Node::Dir;
        }
        if !exists(&key) {
            return Node::Missing;
        }
        let variants = [Encoding::Br, Encoding::Zstd, Encoding::Gzip].map(|encoding| {
            let sidecar = [&key[..], encoding.sidecar()].concat();
            let there = self.files.as_ref().is_some_and(|f| f.contains(&sidecar));
            (there && want.encodings.contains(&encoding)).then(Content::stand_in)
        });
        tape::served(&key, self.files.is_none());
        Node::File(Rc::new(FileEntry {
            identity: Content::stand_in(),
            variants,
            last_modified: None,
            mtime: 1,
            content_type: content_type(&key),
        }))
    }
}

/// Whether a listed file lies below `key`.
fn is_dir(files: &BTreeSet<Vec<u8>>, key: &[u8]) -> bool {
    let mut below = key.to_vec();
    if !below.ends_with(b"/") {
        below.push(b'/');
    }
    files
        .range(below.clone()..)
        .next()
        .is_some_and(|file| file.starts_with(&below))
}

/// `root/rel[0]/rel[1]..` with repeated and trailing slashes removed. `None` when a part has a
/// `..` segment, or the root is empty.
fn key(root: &[u8], rel: &[&[u8]]) -> Option<Vec<u8>> {
    if root.is_empty() {
        return None;
    }
    let mut key = root.to_vec();
    while key.len() > 1 && key.ends_with(b"/") {
        key.pop();
    }
    for part in rel {
        for segment in part.split(|&b| b == b'/').filter(|s| !s.is_empty()) {
            if segment == b".." {
                return None;
            }
            if !key.ends_with(b"/") {
                key.push(b'/');
            }
            key.extend_from_slice(segment);
        }
    }
    Some(key)
}
