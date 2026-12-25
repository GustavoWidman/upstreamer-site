//! `json!` with serde_json's syntax, for a small module: an object is a table the compiler lays
//! out and one function fills, and a value moves into it instead of being serialized.

use serde_json::{Map, Value};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

macro_rules! json {
    ({ $($fields:tt)* }) => { $crate::play::json!(@fields [] $($fields)*) };
    (@fields [$($out:tt)*]) => { $crate::play::json::object(&mut [$($out)*]) };
    (@fields [$($out:tt)*] $key:literal : null $(, $($rest:tt)*)?) => {
        $crate::play::json!(@fields [$($out)* ($key, ::serde_json::Value::Null),] $($($rest)*)?)
    };
    (@fields [$($out:tt)*] $key:literal : [] $(, $($rest:tt)*)?) => {
        $crate::play::json!(
            @fields [$($out)* ($key, ::serde_json::Value::Array(Vec::new())),] $($($rest)*)?
        )
    };
    (@fields [$($out:tt)*] $key:literal : { $($inner:tt)* } $(, $($rest:tt)*)?) => {
        $crate::play::json!(
            @fields [$($out)* ($key, $crate::play::json!({ $($inner)* })),] $($($rest)*)?
        )
    };
    (@fields [$($out:tt)*] $key:literal : $value:expr $(, $($rest:tt)*)?) => {
        $crate::play::json!(
            @fields [$($out)* ($key, $crate::play::json::ToJson::json($value)),] $($($rest)*)?
        )
    };
    ($value:expr) => { $crate::play::json::ToJson::json($value) };
}
pub(crate) use json;

pub(crate) fn object(fields: &mut [(&str, Value)]) -> Value {
    let mut out = Map::new();
    for (key, value) in fields {
        out.insert((*key).to_owned(), value.take());
    }
    Value::Object(out)
}

pub(crate) trait ToJson {
    fn json(self) -> Value;
}

macro_rules! from {
    ($($ty:ty)*) => {
        $(impl ToJson for $ty {
            fn json(self) -> Value {
                self.into()
            }
        })*
    };
}
from!(bool u8 u16 u32 u64 usize i64 f64 &str String);

impl ToJson for Value {
    fn json(self) -> Value {
        self
    }
}

impl<T: ToJson> ToJson for Option<T> {
    fn json(self) -> Value {
        self.map_or(Value::Null, ToJson::json)
    }
}

impl<T: ToJson> ToJson for Vec<T> {
    fn json(self) -> Value {
        Value::Array(self.into_iter().map(ToJson::json).collect())
    }
}

impl<T: ToJson, const N: usize> ToJson for [T; N] {
    fn json(self) -> Value {
        Value::Array(self.into_iter().map(ToJson::json).collect())
    }
}

impl<T: ToJson + Clone> ToJson for &[T] {
    fn json(self) -> Value {
        Value::Array(self.iter().cloned().map(ToJson::json).collect())
    }
}

/// For what is only borrowed.
impl<T: ToJson + Clone> ToJson for &T {
    fn json(self) -> Value {
        self.clone().json()
    }
}

impl ToJson for std::borrow::Cow<'_, str> {
    fn json(self) -> Value {
        self.into_owned().into()
    }
}

impl ToJson for Map<String, Value> {
    fn json(self) -> Value {
        Value::Object(self)
    }
}

impl ToJson for Box<str> {
    fn json(self) -> Value {
        String::from(self).into()
    }
}

impl ToJson for BTreeMap<String, String> {
    fn json(self) -> Value {
        let fields = self.into_iter().map(|(key, value)| (key, value.into()));
        Value::Object(fields.collect())
    }
}

impl ToJson for &Path {
    fn json(self) -> Value {
        self.display().to_string().into()
    }
}

impl ToJson for PathBuf {
    fn json(self) -> Value {
        self.as_path().json()
    }
}

/// A pair, like a header field, is a list of two.
impl ToJson for (&str, &str) {
    fn json(self) -> Value {
        [self.0, self.1].json()
    }
}
