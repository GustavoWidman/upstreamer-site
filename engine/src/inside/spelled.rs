//! Child of `plan::template`: a template the compiler built itself, as a config would spell it.

use super::*;

pub(crate) fn spelled(template: &Template) -> String {
    let mut out = String::new();
    for part in &template.parts {
        match part {
            Part::Lit(literal) => {
                let text = String::from_utf8_lossy(literal);
                out.push_str(&text.replace('{', "{{").replace('}', "}}"));
            }
            Part::Ph(Placeholder::Host) => out.push_str("{host}"),
            Part::Ph(Placeholder::Uri) => out.push_str("{uri}"),
            Part::Ph(other) => out.push_str(&format!("{{{other:?}}}")),
        }
    }
    out
}
