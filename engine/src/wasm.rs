//! The functions as a page calls them. Values cross as JSON text, which the browser's own
//! parser turns into objects faster than one call per field would.

use serde_json::Value;
use std::collections::BTreeMap;
use wasm_bindgen::prelude::*;

#[wasm_bindgen(typescript_custom_section)]
const TYPES: &str = include_str!("types.d.ts");

#[wasm_bindgen(skip_typescript)]
pub fn inspect(text: &str, format: &str, includes: &JsValue) -> JsValue {
    to_js(&crate::inspect(text, format, &includes_of(includes)))
}

#[wasm_bindgen(skip_typescript)]
pub fn trace(text: &str, format: &str, request: &JsValue, includes: &JsValue) -> JsValue {
    let now = (js_sys::Date::now() / 1000.0) as i64;
    let request = from_js(request);
    to_js(&crate::trace(
        text,
        format,
        &request,
        &includes_of(includes),
        now,
    ))
}

#[wasm_bindgen(skip_typescript)]
pub fn convert(text: &str, from: &str) -> JsValue {
    to_js(&crate::convert(text, from))
}

#[wasm_bindgen(skip_typescript)]
pub fn version() -> String {
    crate::UPSTREAMER_VERSION.to_owned()
}

fn to_js(value: &Value) -> JsValue {
    js_sys::JSON::parse(&value.to_string()).unwrap_or(JsValue::NULL)
}

/// `Null` for what JSON has no form for, like `undefined`.
fn from_js(value: &JsValue) -> Value {
    let text = js_sys::JSON::stringify(value).ok();
    let text = text.and_then(|text| text.as_string());
    text.and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn includes_of(value: &JsValue) -> BTreeMap<String, String> {
    serde_json::from_value(from_js(value)).unwrap_or_default()
}
