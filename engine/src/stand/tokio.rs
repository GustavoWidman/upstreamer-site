//! A clock that never runs out.

pub(crate) mod time {
    use std::time::Duration;

    pub(crate) struct Elapsed;

    pub(crate) async fn timeout<F: Future>(_: Duration, work: F) -> Result<F::Output, Elapsed> {
        Ok(work.await)
    }
}
