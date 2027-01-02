//! Carves the config compiler and the router out of upstreamer's source.
//!
//! `UPSTREAMER_SRC` names the source of a release. Most modules this crate needs are taken as
//! they are. A module whose file also holds what a browser has no use for (sockets, TLS,
//! compressors) gives only the items listed here, copied byte for byte. `crate::stand` has the
//! ends that are left open: an origin that always answers, a catalog of files a visitor names.
//! [`ABSOLUTE`] is the only edit.
//!
//! Nothing here falls back. An item that is gone fails the build by name. A function that code
//! of this crate stands in for, or repeats a part of, is pinned by a fingerprint of its text,
//! and a release that changes it fails the build until someone has read the change.

use proc_macro2::TokenStream;
use quote::ToTokens;
use std::collections::BTreeMap;
use std::ops::Range;
use std::path::{Path, PathBuf};
use std::{env, fs};
use syn::spanned::Spanned;

/// What the generated crate takes of one file.
struct Module {
    file: &'static str,
    take: Take,
    /// Items left out of a file taken whole.
    without: &'static [&'static str],
    /// Modules of `src/inside`, which become children of this one to reach its private items.
    inside: &'static [&'static str],
}

enum Take {
    Whole,
    /// `uses` replaces the file's own imports, which name what is not here.
    Items {
        uses: &'static str,
        items: &'static [&'static str],
    },
}

const fn whole(file: &'static str) -> Module {
    Module {
        file,
        take: Take::Whole,
        without: &[],
        inside: &[],
    }
}

const fn items(
    file: &'static str,
    uses: &'static str,
    items: &'static [&'static str],
    inside: &'static [&'static str],
) -> Module {
    Module {
        file,
        take: Take::Items { uses, items },
        without: &[],
        inside,
    }
}

const MODULES: &[Module] = &[
    whole("config/mod.rs"),
    whole("config/acme.rs"),
    whole("config/auth.rs"),
    whole("config/cache.rs"),
    whole("config/forward.rs"),
    whole("config/trust.rs"),
    whole("config/toml.rs"),
    whole("config/toml/convert.rs"),
    whole("plan/mod.rs"),
    whole("plan/cond.rs"),
    Module {
        inside: &["spelled"],
        ..whole("plan/template.rs")
    },
    whole("plan/compile.rs"),
    whole("plan/compile/acme.rs"),
    whole("plan/compile/auth.rs"),
    whole("plan/compile/auth/basic.rs"),
    items(
        "plan/compile/cache.rs",
        "use super::{Compiler, Ctx, Where, fmt_duration};
         use crate::cache::{policy, store::Store};
         use crate::config::cache::{CacheSettings, CacheSpec, StoreSettings, Ttl};
         use crate::config::{Dur, Members, ProxySpec, Size};
         use crate::msg::{HeaderName, Known};
         use crate::plan::template::{Placeholder, Scope};
         use crate::plan::{
             CLIENT_FIELDS, CachePlan, CachedProxy, DiskSpec, HeaderOp, ProxyPlan, StoreSpec,
             Template, Terminal, client_field,
         };
         use crate::stand::aws_lc_rs;
         use std::sync::Arc;",
        &[
            "const DEFAULT_SIZE",
            "const DEFAULT_MEMORY",
            "const MIN_SIZE",
            "const MIN_SLICE",
            "const COMMON",
            "struct Settings",
            "impl Default for Settings",
            "impl Compiler",
            "fn bytes",
            "fn identity",
            "fn is_address",
            "fn only_address",
            "fn addressed",
            "impl Site",
            "fn varying",
        ],
        &[],
    ),
    whole("plan/compile/forward.rs"),
    whole("plan/compile/key.rs"),
    whole("plan/compile/labels.rs"),
    whole("plan/compile/limit.rs"),
    whole("plan/compile/trust.rs"),
    whole("plan/compile/upstream.rs"),
    Module {
        inside: &["hosts"],
        ..whole("plan/host.rs")
    },
    Module {
        inside: &["text"],
        ..whole("plan/load.rs")
    },
    whole("decimal.rs"),
    whole("exchange.rs"),
    whole("key.rs"),
    whole("limit.rs"),
    whole("msg.rs"),
    whole("pipeline.rs"),
    whole("spare.rs"),
    whole("trust.rs"),
    whole("trust/cloudflare.rs"),
    whole("upstream/mod.rs"),
    whole("upstream/balance.rs"),
    whole("upstream/maglev.rs"),
    whole("upstream/tables.rs"),
    whole("files/negotiate.rs"),
    whole("proto/head.rs"),
    whole("proto/h1/client.rs"),
    Module {
        without: &["fn run_steps", "fn run_careful"],
        inside: &["run_steps"],
        ..whole("route.rs")
    },
    items(
        "auth.rs",
        "mod basic;
         mod forward;
         pub(crate) mod password;
         pub(crate) use crate::stand::logins;
         use crate::body::RequestBody;
         use crate::exchange::{Auth, AuthResult, Exchange};
         use crate::msg::{BadPath, Fields, Known, ResponseHead, Status, folded, spells};
         use crate::pipeline::{self, Response};
         use crate::plan::{AuthPlan, Check, SitePlan};
         use crate::route::{self, Effects, Outcome};
         use crate::runtime::{Core, CoreSnapshot};",
        &[
            "struct Identity",
            "impl Identity",
            "fn remove",
            "fn prepare",
            "fn run",
            "enum Refusal",
            "fn finish",
        ],
        &[],
    ),
    items(
        "auth/forward.rs",
        "use super::{Refusal, remove};
         use crate::body::{Body, RequestBody};
         use crate::exchange::{ASpan, Auth, Exchange};
         use crate::interim::Interim;
         use crate::log::debug;
         use crate::msg::{Fields, Known, ResponseHead, spells};
         use crate::pipeline::Response;
         use crate::plan::{CLIENT_FIELDS, ForwardPlan, drop_respelled};
         use crate::proxy::ProxyError;
         use crate::runtime::{Core, CoreSnapshot};
         use crate::stand::tokio;
         use smallvec::SmallVec;
         use std::time::Duration;",
        &[
            "const MAX_DRAIN",
            "fn check",
            "fn unanswered",
            "fn goes",
            "fn request",
            "fn drain",
            "fn note_user",
            "fn note_all",
        ],
        &["ask"],
    ),
    items(
        "auth/basic.rs",
        "use super::logins::{Asked, Login, logins};
         use super::{Refusal, remove};
         use crate::body::RequestBody;
         use crate::exchange::{Exchange, Refused, RefusedBy};
         use crate::msg::{Fields, Known, Status};
         use crate::plan::BasicPlan;
         use crate::plan::template::net;
         use crate::runtime::Core;
         use crate::stand::tokio;
         use base64ct::{Base64, Encoding};
         use zeroize::Zeroizing;",
        &[
            "fn check",
            "fn refuse",
            "struct Credentials",
            "impl Credentials",
        ],
        &[],
    ),
    items(
        "auth/password.rs",
        "use argon2::Params;
         use base64ct::{Base64Bcrypt, Base64Unpadded, Encoding};
         use std::fmt;",
        &[
            "const MAX_BCRYPT_COST",
            "const MAX_ARGON2_MEMORY",
            "const MAX_ARGON2_PASSES",
            "const NOT_A_HASH",
            "const BROKEN_BCRYPT",
            "const BROKEN_ARGON2",
            "fn holds_hash",
            "fn user",
            "struct Hash",
            "enum Parts",
            "impl fmt::Debug for Hash",
            "fn bcrypt",
            "fn argon2id",
            "fn number",
        ],
        &["hash"],
    ),
    whole("cache/policy.rs"),
    whole("cache/record.rs"),
    items(
        "cache/mod.rs",
        "mod answer;
         mod compressed;
         mod copy;
         pub(crate) mod policy;
         pub(crate) mod purge;
         mod record;
         mod slices;
         pub(crate) use crate::stand::store::{self, Original};
         pub(crate) use answer::{change, fetch, lookup, may_change};
         pub(crate) use copy::Filling;
         pub(crate) use slices::Slices;
         use crate::plan::{Plan, StoreSpec};
         use policy::Freshness;
         use std::sync::Arc;
         use store::{Ear, Inbound, Left, Local, OnDisk, Store};",
        &[
            "struct Cache",
            "const FILES",
            "impl Cache",
            "struct CoreCache",
            "impl CoreCache",
        ],
        &[],
    ),
    items(
        "cache/purge.rs",
        "use crate::msg;
         use std::borrow::Cow;",
        &["fn split_url", "fn with_one_host"],
        &[],
    ),
    items("cache/compressed.rs", "", &["const KEY", "fn is_key"], &[]),
    items(
        "cache/copy.rs",
        "use super::policy::Freshness;
         use super::record;
         use super::store::FillGuard;
         use crate::msg::Fields;",
        &["struct Copy", "impl Copy"],
        &["filling"],
    ),
    items(
        "cache/answer.rs",
        "use super::copy::{Copy, Filling};
         use super::slices::{File, Kept, More, Part, Slices};
         use super::policy::{
             self, AcceptEncoding, Arrival, Asked, CacheStatus, Class, Defaults, Forwarded,
             Freshness, State, Storable, Vary,
         };
         use super::store::{self, Ended, FillGuard, Instant, Reading, Role, Stored};
         use super::{CoreCache, Original, purge, record};
         use crate::body::{Body, Lender, PIECE, RequestBody};
         use crate::exchange::{ASpan, CacheResult, Exchange, Scheme};
         use crate::files::negotiate::{self, Conditional, RangeDecision, Validators};
         use crate::files::{FileBody, Source};
         use crate::interim::Interim;
         use crate::msg::{Fields, Known, Method, ResponseHead, Status, spells};
         use crate::observe::Started;
         use crate::pipeline::{self, Response};
         use crate::plan::{CachePlan, CachedProxy, ProxyPlan};
         use crate::proto::h1::codec::Framing;
         use crate::proxy::{self, ProxyError};
         use crate::runtime::{Core, CoreSnapshot};
         use smallvec::SmallVec;
         use std::io::{self, Write};
         use std::ops::Range;
         use std::rc::Rc;
         use std::sync::Arc;
         use std::time::Duration;",
        &[
            "type Object",
            "const FOLLOW",
            "const SOON",
            "enum Missed",
            "struct Query",
            "fn lookup",
            "fn fetch",
            "fn may_change",
            "fn change",
            "fn is_safe",
            "struct Change",
            "impl Change",
            "impl Drop for Change",
            "fn sent_host",
            "fn write_uri",
            "fn url",
            "fn asked_url",
            "struct Origin",
            "impl Origin",
            "fn failed",
            "struct Step",
            "impl Step",
            "struct Asking",
            "impl Asking",
            "struct Asker",
            "impl Asker",
            "fn arrival",
            "fn decode",
            "fn whole_head",
            "fn of_other_bytes",
            "fn opened",
            "fn clear",
            "fn any",
            "fn answers",
            "fn shares",
            "fn prepare",
            "fn conditions",
            "fn select",
            "fn not_modified",
            "fn set_age",
            "fn remove",
            "fn content_range",
            "fn of_file",
            "fn part",
            "fn pieces",
        ],
        &["background"],
    ),
    items(
        "cache/slices.rs",
        "use super::answer::{Asker, FOLLOW, Object, abandon, any, part};
         use super::copy::{Copy, Filling};
         use super::policy::Freshness;
         use super::store::{Ended, FillGuard, Instant, Role, Stored};
         use super::{CoreCache, record};
         use crate::body::{Body, Lender, UpstreamBody};
         use crate::files::negotiate;
         use crate::msg::{Known, ResponseHead, Status};
         use crate::runtime::Core;
         use crate::stand::aws_lc_rs;
         use bytes::{Buf, Bytes};
         use std::io;
         use std::ops::Range;
         use std::rc::Rc;",
        &[
            "struct File",
            "impl File",
            "struct Part",
            "impl Part",
            "struct Slices",
            "struct Current",
            "struct More",
            "struct Kept",
            "impl Kept",
            "impl Slices",
            "fn read",
            "fn kept",
        ],
        &[],
    ),
    items(
        "files/mod.rs",
        "pub(crate) use crate::stand::catalog;
         pub(crate) mod negotiate;
         use crate::body::Body;
         use crate::cache::store::Reading;
         use crate::encode::Encoding;
         use crate::exchange::{ASpan, Exchange};
         use crate::msg::{Known, Method, Status};
         use crate::pipeline::Response;
         use crate::plan::FilesPlan;
         use catalog::{Catalog, Content, Data, FileEntry, Node, Want};
         use negotiate::{Conditional, RangeDecision, Validators};
         use std::fs::File;
         use std::io::Write;
         use std::ops::Range;
         use std::rc::Rc;",
        &[
            "struct FileBody",
            "enum Source",
            "struct Options",
            "fn serve",
            "fn serve_with",
            "fn find",
            "fn body",
            "fn local",
            "const CONTENT_RANGE_MAX",
            "fn content_range",
            "fn fmt",
        ],
        &[],
    ),
    items(
        "encode.rs",
        "use crate::body::Body;
         use crate::config::EncodingName;
         use crate::msg::{Known, RequestHead, ResponseHead, Status};
         use smallvec::SmallVec;",
        &[
            "enum Encoding",
            "impl From for Encoding",
            "impl Encoding",
            "const GZIP_LEVEL",
            "struct EncodingSet",
            "impl Default for EncodingSet",
            "impl EncodingSet",
            "const MIN_LENGTH",
            "enum Decision",
            "fn decide",
            "fn negotiated",
            "fn strip_etag_suffix",
            "fn revalidated",
            "fn compressible",
            "fn encoded_head",
            "fn suffix_etag",
        ],
        &["wrap"],
    ),
    items(
        "upstream/health.rs",
        "use crate::log::warning;
         use crate::plan::PassivePlan;
         use crate::proxy::pool::OriginLocal;
         use crate::upstream::Origin;
         use std::sync::Arc;
         use std::sync::atomic::{AtomicBool, AtomicU8, AtomicU32, Ordering};",
        &[
            "const MAX_DOUBLINGS",
            "struct Health",
            "struct Open",
            "impl Drop for Open",
            "const REPORT_EVERY",
            "impl Health",
            "enum Outcome",
            "fn observe",
        ],
        &["hold_out"],
    ),
    items(
        "proxy/mod.rs",
        "use crate::exchange::{Exchange, Proto, Refused, RefusedBy};
         use crate::msg::{Known, Method, Status, Version};
         use crate::interim::Interim;
         use crate::body::RequestBody;
         use crate::pipeline::Response;
         use crate::plan::{OriginId, PoolId, Target};
         use crate::runtime::{Core, CoreSnapshot};
         use crate::upstream::balance::{self, Tried};
         use crate::upstream::health::{self, Outcome};
         use std::io;
         mod http2;
         pub(crate) use crate::stand::pool;
         pub(crate) use crate::stand::body::Upgrade;",
        &[
            "enum ProxyError",
            "impl ProxyError",
            "enum Attempts",
            "impl Attempts",
            "fn pick",
            "fn settle",
            "fn replayable",
            "fn via",
            "fn max_forwards",
            "fn final_recipient",
            "fn wants_upgrade",
            "fn names_h2c",
        ],
        &["forward"],
    ),
    items(
        "proxy/http2.rs",
        "use crate::exchange::Exchange;
         use crate::msg::Known;
         use crate::proto::h1::codec::OutFraming;
         use crate::proto::h2::put_line;
         use std::io::Write;",
        &["fn write_request_head"],
        &[],
    ),
    items(
        "proto/mod.rs",
        "pub(crate) mod h1 { pub(crate) mod client; pub(crate) mod codec; }
         pub(crate) mod h2;
         mod head;
         use crate::msg::spells;",
        &["fn framing_alias", "fn parse_length"],
        &["intake"],
    ),
    items(
        "proto/h2/mod.rs",
        "mod client;
         mod engine;
         pub(crate) use client::{lines, put_line};
         pub(super) fn max_header_list() -> usize { engine::MAX_HEADER_LIST }",
        &[],
        &[],
    ),
    items(
        "proto/h2/client.rs",
        "",
        &["const LINE_HEAD", "fn put_line", "fn lines"],
        &[],
    ),
    items("proto/h2/engine.rs", "", &["const MAX_HEADER_LIST"], &[]),
    items(
        "proto/h1/codec.rs",
        "use crate::decimal;
         use crate::msg::{Fields, Known, Method, RequestHead, Status, Version};
         use crate::proto::framing_alias;
         use std::mem::MaybeUninit;",
        &[
            "struct Limits",
            "const MAX_HEADER_FIELDS",
            "const FIELD_SLOTS",
            "enum Framing",
            "enum Parsed",
            "struct RequestExtra",
            "enum ParseError",
            "impl ParseError",
            "fn names_other_version",
            "type Slots",
            "fn slots",
            "fn slot_count",
            "fn head_len",
            "fn oversized_request",
            "fn crlf_only",
            "fn version",
            "fn trim_ows",
            "fn copy_fields",
            "fn elements",
            "fn declared_framing",
            "fn parse_length",
            "fn keep_alive",
            "fn parse_request",
            "fn later_minor",
            "fn parse_request_head",
            "enum OutFraming",
            "fn push_field",
            "fn push_end_to_end",
            "fn push_upgrade",
            "fn push_framing",
            "fn write_request_head",
        ],
        &[],
    ),
    items(
        "forward/mod.rs",
        "pub(crate) mod proxy_protocol;",
        &[],
        &[],
    ),
    whole("forward/proxy_protocol.rs"),
    items("net/mod.rs", "pub(crate) mod listen;", &[], &[]),
    items(
        "net/listen.rs",
        "use crate::plan::ListenerKind;",
        &["enum SocketKind", "impl SocketKind"],
        &[],
    ),
    items(
        "metrics/mod.rs",
        "pub(crate) mod counters;
         pub(crate) mod render;
         pub(crate) use counters::Cause;
         pub(crate) use crate::stand::metrics::{Counters, serve};
         use crate::exchange::{AuthResult, CacheResult};
         use crate::plan::{ListenerKind, Plan};
         use std::collections::HashSet;",
        &["fn series"],
        &[],
    ),
    items(
        "metrics/counters.rs",
        "",
        &[
            "const BUCKETS_US",
            "const BUCKETS",
            "const CLASSES",
            "enum Cause",
            "impl Cause",
            "mod forward",
        ],
        &[],
    ),
    items(
        "metrics/render.rs",
        "",
        &["const CONTENT_TYPE", "const FIXED_SERIES"],
        &[],
    ),
    items(
        "acme/mod.rs",
        "pub(crate) mod http;
         pub(crate) use crate::stand::acme::http01;
         use crate::config::acme::Challenge;
         use std::path::PathBuf;",
        &["struct AcmePlan", "impl AcmePlan"],
        &[],
    ),
    items(
        "acme/http.rs",
        "use std::fmt;",
        &["struct Url", "impl Url", "impl fmt::Display for Url"],
        &[],
    ),
    items(
        "discover/mod.rs",
        "use std::net::SocketAddr;
         use std::sync::Arc;",
        &[
            "enum SourceKey",
            "impl SourceKey",
            "struct Found",
            "enum SourceState",
        ],
        &[],
    ),
    items(
        "runtime/mod.rs",
        "pub(crate) use crate::stand::runtime::{Core, CoreSnapshot, monotonic_nanos};
         use crate::plan::{Plan, RegexId};",
        &["struct RegexCaches", "impl RegexCaches"],
        &[],
    ),
    items(
        "lib.rs",
        "use crate::plan::Diagnostic;
         use crate::plan::load::Costs;
         use std::path::PathBuf;",
        &[
            "enum CheckInput",
            "struct ExpectedPorts",
            "struct CheckReport",
        ],
        &[],
    ),
    items(
        "main.rs",
        "use crate::CheckReport;
         use crate as upstreamer;
         use std::path::Path;",
        &["fn summary", "fn count", "fn convert_bytes"],
        &["program"],
    ),
];

/// The generated crate's root. `lib.rs` includes it.
const ROOT: &[(&str, &str)] = &[
    ("acme", "acme/mod.rs"),
    ("auth", "auth.rs"),
    ("cache", "cache/mod.rs"),
    ("config", "config/mod.rs"),
    ("decimal", "decimal.rs"),
    ("discover", "discover/mod.rs"),
    ("encode", "encode.rs"),
    ("exchange", "exchange.rs"),
    ("files", "files/mod.rs"),
    ("forward", "forward/mod.rs"),
    ("key", "key.rs"),
    ("library", "lib.rs"),
    ("limit", "limit.rs"),
    ("metrics", "metrics/mod.rs"),
    ("msg", "msg.rs"),
    ("net", "net/mod.rs"),
    ("pipeline", "pipeline.rs"),
    ("plan", "plan/mod.rs"),
    ("program", "main.rs"),
    ("proto", "proto/mod.rs"),
    ("proxy", "proxy/mod.rs"),
    ("route", "route.rs"),
    ("runtime", "runtime/mod.rs"),
    ("spare", "spare.rs"),
    ("trust", "trust.rs"),
    ("upstream", "upstream/mod.rs"),
];

/// Code this crate repeats or stands in for: the item, its fingerprint, and where the
/// counterpart is.
const PINS: &[(&str, &str, &str, &str)] = &include!("pins.rs");

/// Changed wherever it is copied. On unix a path is absolute when it has a root, but the standard
/// library calls no path absolute on wasm32-unknown-unknown.
const ABSOLUTE: (&str, &str) = (".is_absolute()", ".has_root()");

/// What else is changed in what is copied, by file.
///
/// The sizes of a response cache are as wide here as where the program runs: one on disk is easily
/// larger than the 4 GiB that a `usize` of wasm32 counts.
///
/// A plan keeps the names of its sites, steps and variables, by which a page points at them.
/// Upstreamer needs none of them once a config is compiled.
const EDITS: &[(&str, &[(&str, &str)])] = &[
    (
        "plan/mod.rs",
        &[
            ("pub max_object: usize", "pub max_object: u64"),
            ("pub size: usize", "pub size: u64"),
            ("pub memory: usize", "pub memory: u64"),
            (
                "struct SitePlan {\n",
                "struct SitePlan {\n    pub name: Box<str>,\n",
            ),
            (
                "struct Step {\n",
                "struct Step {\n    pub name: Option<Box<str>>,\n",
            ),
            ("#[cfg(test)]\n    pub var_names", "pub var_names"),
        ],
    ),
    (
        "plan/load.rs",
        &[
            ("cache_bytes: usize", "cache_bytes: u64"),
            ("disk_bytes: usize", "disk_bytes: u64"),
        ],
    ),
    (
        "plan/compile.rs",
        &[
            ("#[cfg(test)]\n        var_names", "var_names"),
            (
                "        SitePlan {\n            headers: std::mem::take",
                "        SitePlan {\n            name: site.name.as_str().into(),\n            headers: std::mem::take",
            ),
            (
                "Step { when, action }",
                "Step { name: step.name.as_deref().map(Into::into), when, action }",
            ),
            (
                "    Step {\n        when: Some(",
                "    Step {\n        name: Some(\"acme_challenge\".into()),\n        when: Some(",
            ),
            (
                "        Step {\n            when: None,",
                "        Step {\n            name: Some(\"not_found\".into()),\n            when: None,",
            ),
            (
                "steps.push(Step {\n",
                "steps.push(Step {\n        name: Some(\"redirect_http\".into()),\n",
            ),
            (
                "    ];\n    SitePlan {\n",
                "    ];\n    SitePlan {\n        name: TOKENS_SITE.into(),\n",
            ),
            (
                "    });\n    SitePlan {\n",
                "    });\n    SitePlan {\n        name: REDIRECT_SITE.into(),\n",
            ),
        ],
    ),
    (
        "proxy/http2.rs",
        &[("fn write_request_head", "pub(super) fn write_request_head")],
    ),
    (
        "cache/purge.rs",
        &[("pub(super) fn with_one_host", "pub(crate) fn with_one_host")],
    ),
    (
        "plan/compile/cache.rs",
        &[
            ("SIZE: usize", "SIZE: u64"),
            ("MEMORY: usize", "MEMORY: u64"),
            (" size: usize", " size: u64"),
            ("max_object: usize", "max_object: u64"),
            ("Option<usize>", "Option<u64>"),
            ("(size: Size) -> usize", "(size: Size) -> u64"),
            ("usize::try_from(size.0).unwrap_or(usize::MAX)", "size.0"),
        ],
    ),
    (
        "cache/answer.rs",
        &[
            (
                "left: self.rules.max_object",
                "left: usize::try_from(self.rules.max_object).unwrap_or(usize::MAX)",
            ),
            (
                "len <= self.rules.max_object",
                "len as u64 <= self.rules.max_object",
            ),
        ],
    ),
];

fn main() {
    println!("cargo::rerun-if-env-changed=UPSTREAMER_SRC");
    println!("cargo::rerun-if-changed=build.rs");
    println!("cargo::rerun-if-changed=pins.rs");
    println!("cargo::rerun-if-changed=Cargo.lock");
    let source = env::var_os("UPSTREAMER_SRC").unwrap_or_else(|| {
        fail("UPSTREAMER_SRC is not set: it names the upstreamer source to build from (`nix develop` sets it)")
    });
    let source = PathBuf::from(source);
    println!("cargo::rerun-if-changed={}", source.join("src").display());
    let here = PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").expect("cargo sets it"));
    let out = PathBuf::from(env::var_os("OUT_DIR").expect("cargo sets it")).join("upstreamer");
    let release = version(&source);
    println!("cargo::rustc-env=UPSTREAMER_VERSION={release}");
    let examples = source.join("examples");
    println!(
        "cargo::rustc-env=UPSTREAMER_EXAMPLES={}",
        examples.display()
    );

    let mut problems = locked(&here, &source);
    let mut parsed: BTreeMap<&str, Source> = BTreeMap::new();
    for file in MODULES
        .iter()
        .map(|m| m.file)
        .chain(PINS.iter().map(|pin| pin.0))
    {
        parsed
            .entry(file)
            .or_insert_with(|| Source::read(&source.join("src").join(file)));
    }
    for (file, item, pinned, counterpart) in PINS {
        match parsed[file].fingerprint(item) {
            None => problems.push(format!(
                "src/{file} has no `{item}`, which engine/{counterpart} follows"
            )),
            Some(found) if found != *pinned => problems.push(format!(
                "`{item}` of src/{file} is not the one engine/{counterpart} was written against. \
                 Read what changed, bring that file in line, then pin {found} in engine/pins.rs"
            )),
            Some(_) => {}
        }
    }
    let _ = fs::remove_dir_all(&out);
    for module in MODULES {
        match carve(module, &parsed[module.file], &here) {
            Ok(text) => {
                let mut text = text.replace(ABSOLUTE.0, ABSOLUTE.1);
                let edits = EDITS.iter().filter(|(file, _)| *file == module.file);
                for (from, to) in edits.flat_map(|(_, changes)| *changes) {
                    if !text.contains(from) {
                        problems.push(format!("src/{} has no `{from}` to change", module.file));
                    }
                    text = text.replace(from, to);
                }
                let path = out.join(placed(module.file));
                fs::create_dir_all(path.parent().expect("a file has a directory"))
                    .and_then(|()| fs::write(&path, text))
                    .unwrap_or_else(|e| fail(&format!("{}: {e}", path.display())));
            }
            Err(missing) => problems.extend(missing),
        }
    }
    if !problems.is_empty() {
        fail(&format!(
            "upstreamer {release} does not fit this crate:\n- {}",
            problems.join("\n- ")
        ));
    }
    let root: String = ROOT
        .iter()
        .map(|(name, file)| {
            format!(
                "#[allow(dead_code, unused, clippy::all)]\n#[path = {:?}]\nmod {name};\n",
                out.join(placed(file))
            )
        })
        .collect();
    fs::write(out.with_extension("rs"), root).unwrap_or_else(|e| fail(&e.to_string()));
}

/// Where a carved file goes. A module named by `#[path]`, as the root ones are, looks for its
/// children beside its file: `trust.rs` becomes `trust/mod.rs`, next to `trust/cloudflare.rs`.
fn placed(file: &str) -> PathBuf {
    match file.strip_suffix(".rs") {
        Some(name) if !file.contains('/') => Path::new(name).join("mod.rs"),
        _ => PathBuf::from(file),
    }
}

fn fail(message: &str) -> ! {
    eprintln!("\n{message}\n");
    std::process::exit(1)
}

/// One of upstreamer's files, with the bytes each of its top-level items spans.
struct Source {
    text: String,
    items: Vec<(String, Range<usize>, String)>,
}

impl Source {
    fn read(path: &Path) -> Source {
        let text =
            fs::read_to_string(path).unwrap_or_else(|e| fail(&format!("{}: {e}", path.display())));
        let file =
            syn::parse_file(&text).unwrap_or_else(|e| fail(&format!("{}: {e}", path.display())));
        let items = file
            .items
            .iter()
            .filter_map(|item| {
                let tokens = item.to_token_stream();
                Some((label(item)?, item.span().byte_range(), fingerprint(tokens)))
            })
            .collect();
        Source { text, items }
    }

    fn spans(&self, item: &str) -> Vec<Range<usize>> {
        self.items
            .iter()
            .filter(|(name, ..)| name == item)
            .map(|(_, span, _)| span.clone())
            .collect()
    }

    fn fingerprint(&self, item: &str) -> Option<&str> {
        self.items
            .iter()
            .find(|(name, ..)| name == item)
            .map(|(.., print)| print.as_str())
    }
}

/// `fn serve`, `struct Url`, `impl Url`, `impl From for Encoding`. `None` for imports, modules,
/// macros and tests.
fn label(item: &syn::Item) -> Option<String> {
    use syn::Item as I;
    let last = |path: &syn::Path| path.segments.last().map(|s| s.ident.to_string());
    Some(match item {
        I::Const(i) => format!("const {}", i.ident),
        I::Static(i) => format!("static {}", i.ident),
        I::Enum(i) => format!("enum {}", i.ident),
        I::Mod(i) => format!("mod {}", i.ident),
        I::Struct(i) => format!("struct {}", i.ident),
        I::Type(i) => format!("type {}", i.ident),
        I::Trait(i) => format!("trait {}", i.ident),
        I::Fn(i) => format!("fn {}", i.sig.ident),
        I::Impl(i) => {
            let syn::Type::Path(of) = &*i.self_ty else {
                return None;
            };
            let of = last(&of.path)?;
            match &i.trait_ {
                None => format!("impl {of}"),
                Some((_, path, _)) if path.segments.len() > 1 => {
                    let path: Vec<String> =
                        path.segments.iter().map(|s| s.ident.to_string()).collect();
                    format!("impl {} for {of}", path.join("::"))
                }
                Some((_, path, _)) => format!("impl {} for {of}", last(path)?),
            }
        }
        _ => return None,
    })
}

/// FNV-1a over the item's tokens, so neither comments nor layout change it.
fn fingerprint(tokens: TokenStream) -> String {
    fn feed(hash: &mut u64, tokens: TokenStream) {
        let mut tokens = tokens.into_iter().peekable();
        while let Some(token) = tokens.next() {
            // `#[doc = "..."]` is a comment.
            if let proc_macro2::TokenTree::Punct(p) = &token
                && p.as_char() == '#'
                && let Some(proc_macro2::TokenTree::Group(g)) = tokens.peek()
                && g.stream()
                    .into_iter()
                    .next()
                    .is_some_and(|t| t.to_string() == "doc")
            {
                tokens.next();
                continue;
            }
            match token {
                proc_macro2::TokenTree::Group(g) => {
                    mix(hash, format!("{:?}", g.delimiter()).as_bytes());
                    feed(hash, g.stream());
                    mix(hash, b"end");
                }
                other => mix(hash, other.to_string().as_bytes()),
            }
        }
    }
    fn mix(hash: &mut u64, bytes: &[u8]) {
        for &b in bytes.iter().chain(b"\0") {
            *hash = (*hash ^ u64::from(b)).wrapping_mul(0x0000_0100_0000_01b3);
        }
    }
    let mut hash = 0xcbf2_9ce4_8422_2325;
    feed(&mut hash, tokens);
    format!("{hash:016x}")
}

fn carve(module: &Module, source: &Source, here: &Path) -> Result<String, Vec<String>> {
    let mut missing = Vec::new();
    let mut spans_of = |item: &str| {
        let spans = source.spans(item);
        if spans.is_empty() {
            missing.push(format!("src/{} has no `{item}`", module.file));
        }
        spans
    };
    let mut text = match &module.take {
        Take::Whole => {
            let mut text = source.text.clone();
            let mut gone: Vec<Range<usize>> = module
                .without
                .iter()
                .flat_map(|item| spans_of(item))
                .collect();
            gone.sort_by_key(|span| std::cmp::Reverse(span.start));
            for span in gone {
                text.replace_range(span, "");
            }
            text
        }
        Take::Items { uses, items } => {
            let mut spans: Vec<Range<usize>> =
                items.iter().flat_map(|item| spans_of(item)).collect();
            spans.sort_by_key(|span| span.start);
            let mut text = format!("{uses}\n");
            for span in spans {
                text.push_str(&source.text[span]);
                text.push_str("\n\n");
            }
            text
        }
    };
    for name in module.inside {
        let path = here.join("src/inside").join(format!("{name}.rs"));
        println!("cargo::rerun-if-changed={}", path.display());
        text.push_str(&format!(
            "\n#[path = {path:?}]\nmod inside_{name};\npub(crate) use inside_{name}::*;\n"
        ));
    }
    match missing.is_empty() {
        true => Ok(text),
        false => Err(missing),
    }
}

fn version(source: &Path) -> String {
    let manifest = fs::read_to_string(source.join("Cargo.toml"))
        .unwrap_or_else(|e| fail(&format!("{}/Cargo.toml: {e}", source.display())));
    manifest
        .lines()
        .find_map(|line| line.strip_prefix("version = \"")?.strip_suffix('"'))
        .unwrap_or_else(|| fail("upstreamer's Cargo.toml names no version"))
        .to_owned()
}

/// The crates whose behaviour shows in a diagnostic or a match, which must be the versions
/// upstreamer is built with.
const SHARED: &[&str] = &[
    "argon2",
    "base64ct",
    "httparse",
    "regex-automata",
    "regex-syntax",
    "serde",
    "serde_json",
    "serde_path_to_error",
    "toml_datetime",
    "toml_edit",
    "toml_parser",
];

fn locked(here: &Path, source: &Path) -> Vec<String> {
    let versions = |path: PathBuf| -> BTreeMap<String, Vec<String>> {
        let text =
            fs::read_to_string(&path).unwrap_or_else(|e| fail(&format!("{}: {e}", path.display())));
        let mut found: BTreeMap<String, Vec<String>> = BTreeMap::new();
        let mut lines = text.lines();
        while let Some(line) = lines.next() {
            let quoted =
                |line: &str, key: &str| Some(line.strip_prefix(key)?.trim_matches('"').to_owned());
            if let Some(name) = quoted(line, "name = ")
                && let Some(version) = lines.next().and_then(|l| quoted(l, "version = "))
            {
                found.entry(name).or_default().push(version);
            }
        }
        found
    };
    let (ours, theirs) = (
        versions(here.join("Cargo.lock")),
        versions(source.join("Cargo.lock")),
    );
    SHARED
        .iter()
        .filter_map(|name| {
            let (ours, theirs) = (ours.get(*name)?, theirs.get(*name)?);
            (!ours.iter().all(|v| theirs.contains(v))).then(|| {
                format!(
                    "upstreamer is built with {name} {}, this crate with {}: \
                     cargo update -p {name} --precise {}",
                    theirs.join(", "),
                    ours.join(", "),
                    theirs[0].split('+').next().unwrap_or(&theirs[0]),
                )
            })
        })
        .collect()
}
