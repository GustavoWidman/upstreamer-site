//! A clock that never runs out, and work that never waits.

/// The first branch, which is always ready.
macro_rules! select {
    (biased; $right:pat = $work:expr => $then:expr, $($rest:tt)*) => {
        match $work.await {
            $right => $then,
        }
    };
}
pub(crate) use select;

pub(crate) mod time {
    use std::time::Duration;

    pub(crate) struct Elapsed;

    pub(crate) async fn timeout<F: Future>(_: Duration, work: F) -> Result<F::Output, Elapsed> {
        Ok(work.await)
    }
}
