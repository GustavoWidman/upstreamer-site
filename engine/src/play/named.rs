//! The plan of a config whose every step is named after where it is written, so that a compiled
//! step says which written one it came from: the compiler drops steps that can never run and
//! splices includes, and carries a step's name through both.
//!
//! A step's id is its JSON pointer. Inside an include it is the including step's id, then
//! `/include`, then the pointer in the fragment. The steps of a derived site, which no config
//! holds, are `derived/<n>/routes/<i>`.

use super::positions::child;
use super::sources::Includes;
use crate::config::{self, Format};
use crate::plan::compile::{self, Sources};
use crate::plan::{Action, Block, Plan, Step};
use serde_json::Value;
use std::cell::RefCell;
use std::collections::HashMap;
use std::io;
use std::path::{Path, PathBuf};

/// The id of site `index` of a plan.
pub(crate) fn site_id(plan: &Plan, index: usize) -> String {
    match index.checked_sub(usize::from(plan.user_sites)) {
        None => format!("/sites/{index}"),
        Some(derived) => format!("derived/{derived}"),
    }
}

/// `document` is a config that compiles with `includes`.
pub(crate) fn plan(document: &Value, includes: &Includes) -> Result<Plan, String> {
    let naming = Naming {
        includes,
        fragments: RefCell::default(),
    };
    let mut document = document.clone();
    for (i, site) in list(&mut document, "sites").enumerate() {
        naming.routes(site, &format!("/sites/{i}"));
    }
    let failed = |what: &str| format!("the renamed config does not {what}");
    let bytes = serde_json::to_vec(&document).map_err(|e| e.to_string())?;
    let config = config::parse_config(Format::Json, &bytes)
        .map_err(|e| failed(&format!("parse: {}: {}", e.pointer, e.message)))?
        .value;
    let (mut plan, _) = compile::compile(&config, &naming, 1).map_err(|d| {
        failed(&format!(
            "compile: {}",
            d.first().map_or(String::new(), |d| d.to_string())
        ))
    })?;
    for index in usize::from(plan.user_sites)..plan.sites.len() {
        let id = site_id(&plan, index);
        for (i, step) in plan.sites[index].routes.steps.iter_mut().enumerate() {
            step.name = Some(format!("{id}/routes/{i}").into());
        }
    }
    Ok(plan)
}

/// Every compiled step of a named plan, by id.
pub(crate) fn steps(plan: &Plan) -> HashMap<&str, &Step> {
    fn walk<'p>(block: &'p Block, found: &mut HashMap<&'p str, &'p Step>) {
        for step in block.steps.iter() {
            if let Some(id) = step.name.as_deref() {
                found.insert(id, step);
            }
            if let Action::Block(nested) = &step.action {
                walk(nested, found);
            }
        }
    }
    let mut found = HashMap::new();
    for site in plan.sites.iter() {
        walk(&site.routes, &mut found);
        for route in site.errors.iter() {
            walk(&route.routes, &mut found);
        }
    }
    found
}

/// The user of a file nobody gave this page, so that a request can pass its step. The hash is of
/// no password anyone knows.
const SOMEONE: &str = "ada";

/// Names steps, and serves each `include` step a fragment of its own whose steps are named.
struct Naming<'a> {
    includes: &'a Includes,
    fragments: RefCell<HashMap<PathBuf, Vec<u8>>>,
}

impl Sources for Naming<'_> {
    fn read(&self, path: &Path) -> io::Result<Vec<u8>> {
        let fragments = self.fragments.borrow();
        if let Some(fragment) = fragments.get(path) {
            return Ok(fragment.clone());
        }
        // The compiler has read every include, so this is a file with users.
        self.includes
            .read(path)
            .or_else(|_| Ok(format!("{SOMEONE}:$2b$04${:.<53}", "").into_bytes()))
    }
}

impl Naming<'_> {
    /// The routes and error routes of a site or a fragment.
    fn routes(&self, holder: &mut Value, id: &str) {
        self.steps(holder, "routes", id);
        for (i, route) in list(holder, "errors").enumerate() {
            self.steps(route, "routes", &format!("{id}/errors/{i}"));
        }
    }

    fn steps(&self, holder: &mut Value, key: &str, id: &str) {
        for (i, step) in list(holder, key).enumerate() {
            let id = format!("{}/{i}", child(id, key));
            self.steps(step, "routes", &id);
            self.steps(step, "firstOf", &id);
            if let Some(path) = step.get("include").and_then(Value::as_str) {
                let own = format!("{id}/include.json");
                if let Some(fragment) = self.fragment(Path::new(path), &format!("{id}/include")) {
                    self.fragments
                        .borrow_mut()
                        .insert(PathBuf::from(&own), fragment);
                }
                step["include"] = own.into();
            }
            step["name"] = id.into();
        }
    }

    fn fragment(&self, path: &Path, id: &str) -> Option<Vec<u8>> {
        let bytes = self.includes.read(path).ok()?;
        let mut fragment = config::document(Format::of(path), &bytes)?.value;
        self.routes(&mut fragment, id);
        serde_json::to_vec(&fragment).ok()
    }
}

fn list<'v>(holder: &'v mut Value, key: &str) -> std::slice::IterMut<'v, Value> {
    holder
        .get_mut(key)
        .and_then(Value::as_array_mut)
        .map(|items| items.iter_mut())
        .unwrap_or_default()
}
