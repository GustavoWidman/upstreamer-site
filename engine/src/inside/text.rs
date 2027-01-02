//! Child of `plan::load`: upstreamer's `load` and `check` for a config that is a text, not a
//! file. The includes come from the caller, and what was compiled comes back beside the report.

use super::*;
use crate::plan::compile::Sources;

pub(crate) struct Compiled {
    pub plan: Plan,
    pub config: config::Config,
    pub doc: Document,
    pub report: crate::CheckReport,
}

pub(crate) fn check_text(
    path: &Path,
    format: Format,
    bytes: &[u8],
    sources: &dyn Sources,
) -> Result<Compiled, Vec<Diagnostic>> {
    let Parsed { value: config, doc } = config::parse_config(format, bytes).map_err(|e| {
        let d = schema_diagnostic(path, e);
        vec![match config::document(format, bytes) {
            Some(doc) => d.locate(&doc),
            None => d,
        }]
    })?;
    let in_config = |diagnostics: Vec<Diagnostic>| -> Vec<Diagnostic> {
        diagnostics
            .into_iter()
            .map(|mut d| {
                if d.file.is_none() {
                    d.file = Some(path.to_path_buf());
                }
                if d.file.as_deref() == Some(path) {
                    d.locate(&doc)
                } else {
                    d
                }
            })
            .collect()
    };
    if config.version != 1 {
        let message = format!(
            "unsupported config version {}; this upstreamer reads version 1",
            config.version
        );
        return Err(in_config(vec![Diagnostic::error(
            Some(path),
            "/version",
            message,
        )]));
    }
    let (plan, warnings) = match compile::compile(&config, sources, 0) {
        Ok((plan, mut warnings)) => {
            if config.sites.is_empty() && config.forwards.is_empty() {
                let message = "nothing is served: add a site or a forward";
                warnings.push(Diagnostic {
                    severity: Severity::Warning,
                    ..Diagnostic::error(Some(path), "", message)
                });
            }
            (plan, in_config(warnings))
        }
        Err(diagnostics) => return Err(in_config(diagnostics)),
    };
    let sites = &plan.sites[..plan.user_sites as usize];
    let costs = Costs {
        pools: plan.pools.len(),
        origins: plan.origins.len(),
        probed: plan.origins.iter().filter(|o| o.probe.is_some()).count(),
        checks: sites
            .iter()
            .map(|s| count_steps(&s.routes, |action| matches!(action, Action::Auth(_))))
            .sum(),
        limits: plan.limits.len(),
        limit_bytes: plan.limits.iter().map(|l| l.slots as usize * 8).sum(),
        cache_bytes: match &plan.cache {
            Some(store) => store.disk.as_ref().map_or(store.size, |disk| disk.memory),
            None => 0,
        },
        disk_bytes: match &plan.cache {
            Some(store) if store.disk.is_some() => store.size,
            _ => 0,
        },
        series: plan.metrics.then(|| crate::metrics::series(&plan)),
        sources: plan.sources.len(),
    };
    let report = crate::CheckReport {
        sites: sites.len(),
        forwards: plan.forwards().count(),
        steps: sites
            .iter()
            .map(|s| {
                count_steps(&s.routes, |_| true)
                    + s.errors
                        .iter()
                        .map(|e| count_steps(&e.routes, |_| true))
                        .sum::<usize>()
            })
            .sum(),
        warnings,
        costs,
    };
    Ok(Compiled {
        plan,
        config,
        doc,
        report,
    })
}
