//! Nothing is logged; the arguments are still type-checked.

macro_rules! discard {
    ($($arg:tt)*) => {
        if false {
            let _ = format_args!($($arg)*);
        }
    };
}

pub(crate) use discard as debug;
pub(crate) use discard as error;
pub(crate) use discard as warning;
