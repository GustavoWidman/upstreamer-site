//! Where each value of a document lies in its text, by JSON pointer: from the first byte of a
//! table's header or a value to the last byte of the last thing inside it.

use crate::config::Format;
use std::collections::HashMap;
use std::ops::Range;
use toml_edit::{Item, Table};

#[derive(Default)]
pub(crate) struct Positions {
    ranges: HashMap<String, Range<usize>>,
    /// Offsets of the line feeds.
    feeds: Vec<usize>,
}

impl Positions {
    /// The positions of a text that parses as `format`; none of any other text.
    pub fn of(text: &str, format: Format) -> Positions {
        let mut found = Positions {
            ranges: HashMap::new(),
            feeds: text
                .bytes()
                .enumerate()
                .filter_map(|(at, b)| (b == b'\n').then_some(at))
                .collect(),
        };
        match format {
            Format::Toml => {
                if let Ok(document) = toml_edit::Document::parse(text) {
                    found.table(document.as_table(), "");
                }
            }
            Format::Json => {
                // Not `IgnoredAny`, which is parsed without a limit on the depth.
                if serde_json::from_str::<serde_json::Value>(text).is_ok() {
                    let mut scan = Json {
                        text: text.as_bytes(),
                        at: 0,
                        found: &mut found,
                    };
                    scan.value("");
                }
            }
        }
        found
    }

    /// 1-based first and last line of the value at `pointer`.
    pub fn lines(&self, pointer: &str) -> Option<[usize; 2]> {
        let range = self.ranges.get(pointer)?;
        let last = range.end.saturating_sub(1).max(range.start);
        Some([self.line(range.start), self.line(last)])
    }

    /// 1-based line and column where the value at `pointer` starts, or its nearest ancestor
    /// that has a place in the text.
    pub fn start(&self, pointer: &str) -> Option<(usize, usize)> {
        let mut pointer = pointer;
        loop {
            if let Some(range) = self.ranges.get(pointer) {
                let line = self.line(range.start);
                let from = match line {
                    1 => 0,
                    _ => self.feeds[line - 2] + 1,
                };
                return Some((line, range.start - from + 1));
            }
            pointer = &pointer[..pointer.rfind('/')?];
        }
    }

    fn line(&self, at: usize) -> usize {
        self.feeds.partition_point(|&feed| feed < at) + 1
    }

    fn put(&mut self, pointer: String, range: Option<Range<usize>>) {
        if let Some(range) = range {
            self.ranges.insert(pointer, range);
        }
    }

    fn table(&mut self, table: &Table, pointer: &str) -> Option<Range<usize>> {
        let mut whole = table.span();
        for (key, item) in table.iter() {
            let at = child(pointer, key);
            let key = table.key(key).and_then(|key| key.span());
            let inner = match item {
                Item::None => None,
                Item::Value(value) => self.value(value, &at),
                Item::Table(table) => self.table(table, &at),
                Item::ArrayOfTables(array) => {
                    let mut all = array.span();
                    for (i, table) in array.iter().enumerate() {
                        let at = format!("{at}/{i}");
                        let one = self.table(table, &at);
                        self.put(at, one.clone());
                        all = join(all, one);
                    }
                    all
                }
            };
            self.put(at, inner.clone().or(key.clone()));
            // A key of a header has its own span too, which may be another table's header.
            let key = matches!(item, Item::Value(_)).then_some(key).flatten();
            whole = join(whole, join(key, inner));
        }
        whole
    }

    fn value(&mut self, value: &toml_edit::Value, pointer: &str) -> Option<Range<usize>> {
        match value {
            toml_edit::Value::Array(array) => {
                for (i, element) in array.iter().enumerate() {
                    let at = format!("{pointer}/{i}");
                    let range = self.value(element, &at);
                    self.put(at, range);
                }
            }
            toml_edit::Value::InlineTable(table) => {
                for (key, element) in table.iter() {
                    let at = child(pointer, key);
                    let range = self.value(element, &at);
                    self.put(at, range);
                }
            }
            _ => {}
        }
        value.span()
    }
}

/// A map key's pointer (RFC 6901).
pub(crate) fn child(pointer: &str, key: &str) -> String {
    format!("{pointer}/{}", key.replace('~', "~0").replace('/', "~1"))
}

fn join(a: Option<Range<usize>>, b: Option<Range<usize>>) -> Option<Range<usize>> {
    match (a, b) {
        (Some(a), Some(b)) => Some(a.start.min(b.start)..a.end.max(b.end)),
        (a, b) => a.or(b),
    }
}

/// A walk over a text that serde_json accepted, so it is well formed and at most 128 deep.
struct Json<'a> {
    text: &'a [u8],
    at: usize,
    found: &'a mut Positions,
}

impl Json<'_> {
    fn space(&mut self) {
        while self.peek().is_ascii_whitespace() {
            self.at += 1;
        }
    }

    /// The byte at hand, 0 at the end.
    fn peek(&self) -> u8 {
        self.text.get(self.at).copied().unwrap_or(0)
    }

    fn value(&mut self, pointer: &str) {
        self.space();
        let start = self.at;
        match self.peek() {
            b'{' => self.items(b'}', |scan, _| {
                let key = scan.string();
                scan.space();
                scan.at += 1;
                scan.value(&child(pointer, &key));
            }),
            b'[' => self.items(b']', |scan, i| scan.value(&format!("{pointer}/{i}"))),
            b'"' => {
                self.string();
            }
            _ => {
                while !matches!(self.peek(), 0 | b',' | b'}' | b']')
                    && !self.peek().is_ascii_whitespace()
                {
                    self.at += 1;
                }
            }
        }
        self.found.put(pointer.to_owned(), Some(start..self.at));
    }

    fn items(&mut self, close: u8, mut item: impl FnMut(&mut Self, usize)) {
        self.at += 1;
        for i in 0.. {
            self.space();
            if self.peek() == close || self.peek() == 0 {
                break;
            }
            item(self, i);
            self.space();
            if self.peek() == b',' {
                self.at += 1;
                self.space();
            }
        }
        self.at += 1;
    }

    fn string(&mut self) -> String {
        let start = self.at;
        self.at += 1;
        while !matches!(self.peek(), b'"' | 0) {
            self.at += if self.peek() == b'\\' { 2 } else { 1 };
        }
        self.at = (self.at + 1).min(self.text.len());
        serde_json::from_slice(&self.text[start..self.at]).unwrap_or_default()
    }
}
