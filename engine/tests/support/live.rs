//! `upstreamer run` on loopback, the origins behind it and the clients in front of it.

use super::{Dir, program};
use std::collections::{BTreeMap, BTreeSet};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const PATIENCE: Duration = Duration::from_secs(10);

/// The headers of an origin's answers. Those of a quiet one stop before the last, and so say
/// nothing about how long the answer is fresh, like the origins of a trace.
const HEADERS: [(&str, &str); 4] = [
    ("server", "echo"),
    ("x-powered-by", "echo"),
    ("content-type", "text/plain"),
    ("cache-control", "max-age=1"),
];

pub fn headers(quiet: bool) -> &'static [(&'static str, &'static str)] {
    match quiet {
        true => &HEADERS[..3],
        false => &HEADERS,
    }
}

/// A listener on a port that no other caller got before. The programs of two tests could listen on
/// one port at the same time, as they set `SO_REUSEPORT`, and would take each other's connections.
fn listener() -> TcpListener {
    static GIVEN: Mutex<BTreeSet<u16>> = Mutex::new(BTreeSet::new());
    loop {
        let socket = TcpListener::bind("127.0.0.1:0").expect("loopback has a port left");
        if GIVEN.lock().unwrap().insert(port_of(&socket)) {
            return socket;
        }
    }
}

fn port_of(socket: &TcpListener) -> u16 {
    socket.local_addr().unwrap().port()
}

/// A port that nothing listens on, for one program of one test.
pub fn free_port() -> u16 {
    port_of(&listener())
}

/// The request heads that origins got since the last [`Seen::take`], with the origin's port.
#[derive(Clone, Default)]
pub struct Seen(Arc<Mutex<Vec<(u16, String)>>>);

impl Seen {
    pub fn take(&self) -> Vec<(u16, String)> {
        std::mem::take(&mut self.0.lock().unwrap())
    }
}

/// A status and header fields.
type Reply = (u16, Vec<(String, String)>);

/// What the auth servers of a test answer next, by port.
#[derive(Clone, Default)]
pub struct Told(Arc<Mutex<BTreeMap<u16, Reply>>>);

impl Told {
    pub fn answer(&self, port: u16, status: u16, fields: Vec<(String, String)>) {
        self.0.lock().unwrap().insert(port, (status, fields));
    }

    fn head(&self, port: u16) -> String {
        let told = self.0.lock().unwrap();
        let (status, fields) = told.get(&port).expect("the engine foresaw the question");
        let mut head = format!("HTTP/1.1 {status} Told\r\ncontent-length: 0\r\n");
        for (name, value) in fields {
            head.push_str(&format!("{name}: {value}\r\n"));
        }
        head + "\r\n"
    }
}

/// Starts an origin that writes down each request head and answers 200. Its threads end with
/// the test.
pub fn origin(seen: &Seen, quiet: bool) -> u16 {
    serve(seen, move |_, request| {
        let mut answer = "HTTP/1.1 200 OK\r\ncontent-length: 3\r\n".to_owned();
        for (name, value) in headers(quiet) {
            answer.push_str(&format!("{name}: {value}\r\n"));
        }
        let bodiless = request.starts_with("HEAD ");
        answer + if bodiless { "\r\n" } else { "\r\nok\n" }
    })
}

/// Starts an auth server that writes down each question and answers what it was told to.
pub fn auth_server(seen: &Seen, told: &Told) -> u16 {
    let told = told.clone();
    serve(seen, move |port, _| told.head(port))
}

/// Answers every request with what `answer` makes of the server's port and the request's head.
fn serve(seen: &Seen, answer: impl Fn(u16, &str) -> String + Clone + Send + 'static) -> u16 {
    let listener = listener();
    let port = port_of(&listener);
    let seen = seen.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming().map_while(Result::ok) {
            let (seen, answer) = (seen.clone(), answer.clone());
            std::thread::spawn(move || {
                let mut stream = BufReader::new(stream);
                while let Some(head) = read_head(&mut stream) {
                    let length = field(&head, "content-length").and_then(|v| v.parse().ok());
                    let mut body = vec![0; length.unwrap_or(0)];
                    if stream.read_exact(&mut body).is_err() {
                        return;
                    }
                    let answer = answer(port, &head);
                    seen.0.lock().unwrap().push((port, head));
                    if stream.get_mut().write_all(answer.as_bytes()).is_err() {
                        return;
                    }
                }
            });
        }
    });
    port
}

/// A head with its empty line. `None` when the peer closed first.
fn read_head(stream: &mut impl BufRead) -> Option<String> {
    let mut head = String::new();
    while !head.ends_with("\r\n\r\n") {
        if stream.read_line(&mut head).ok()? == 0 {
            return None;
        }
    }
    Some(head)
}

fn field<'a>(head: &'a str, name: &str) -> Option<&'a str> {
    let mut lines = head.lines().filter_map(|line| line.split_once(':'));
    let (_, value) = lines.find(|(n, _)| n.eq_ignore_ascii_case(name))?;
    Some(value.trim())
}

/// A running program, killed when dropped.
pub struct Program(Child);

impl Program {
    /// Runs `config.json` of `dir` and waits until every port of `ports` answers and `said` is
    /// in the log.
    pub fn start(dir: &Dir, ports: &[u16], said: &str) -> Program {
        let log = std::fs::File::create(dir.path().join("log")).expect("a log file");
        let child = Command::new(program())
            .args(["run", "config.json", "--workers", "1"])
            .current_dir(dir.path())
            .stdin(Stdio::null())
            .stdout(log.try_clone().unwrap())
            .stderr(log)
            .spawn()
            .expect("the program starts");
        let mut program = Program(child);
        let since = Instant::now();
        let log = || std::fs::read_to_string(dir.path().join("log")).unwrap_or_default();
        while !log().contains(said)
            || !ports
                .iter()
                .all(|&port| TcpStream::connect(("127.0.0.1", port)).is_ok())
        {
            let ended = program.0.try_wait().expect("a child to wait for");
            if ended.is_some() || since.elapsed() > PATIENCE {
                panic!("the program does not serve: {ended:?} {:?}", log());
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        program
    }
}

impl Drop for Program {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

#[derive(Debug)]
pub struct Answer {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: String,
}

/// Sends a request over plain HTTP/1.1 exactly as written. `None` when the connection closes
/// without an answer.
pub fn plain(port: u16, request: &str) -> Option<Answer> {
    let stream = TcpStream::connect(("127.0.0.1", port)).expect("the program listens");
    stream.set_read_timeout(Some(PATIENCE)).unwrap();
    let mut stream = BufReader::new(stream);
    stream.get_mut().write_all(request.as_bytes()).unwrap();
    let head = read_head(&mut stream)?;
    let mut answer = parse(&head);
    let mut body = Vec::new();
    let bodiless = request.starts_with("HEAD ") || matches!(answer.status, 204 | 304);
    if bodiless {
        return Some(answer);
    }
    if let Some(length) = field(&head, "content-length") {
        body.resize(length.parse().expect("a length"), 0);
        stream.read_exact(&mut body).expect("the whole body");
    } else {
        // Chunked: up to the last chunk, which is all a test wants of it.
        let mut line = Vec::new();
        while !line.ends_with(b"0\r\n\r\n")
            && stream.read_until(b'\n', &mut line).is_ok_and(|n| n > 0)
        {}
        body = line;
    }
    answer.body = String::from_utf8_lossy(&body).into_owned();
    Some(answer)
}

/// Sends a request over TLS with curl, as `protocol` (`h1`, `h2` or `h3`). `None` when the
/// handshake is refused.
pub fn secure(protocol: &str, method: &str, url: &str, headers: &[(&str, &str)]) -> Option<Answer> {
    let authority = url.split('/').nth(2).expect("an absolute URL");
    let mut curl = Command::new("curl");
    curl.args([
        "--silent",
        "--show-error",
        "--insecure",
        "--include",
        "--globoff",
    ])
    .args(["--path-as-is", "--max-time", "10", "--request", method])
    .arg(match protocol {
        "h1" => "--http1.1",
        "h2" => "--http2",
        _ => "--http3-only",
    })
    .args(["--resolve", &format!("{authority}:127.0.0.1")])
    // curl's own headers, which the traced request does not have.
    .args(["-H", "User-Agent:", "-H", "Accept:"]);
    for (name, value) in headers {
        curl.args(["-H", &format!("{name}: {value}")]);
    }
    let output = curl.arg(url).output().expect("curl is on the PATH");
    // "SSL connect error", or for QUIC, whose handshake is the connection, "could not connect".
    match (output.status.code(), protocol) {
        (Some(35), "h1" | "h2") | (Some(7), "h3") => return None,
        _ => {}
    }
    let text = String::from_utf8_lossy(&output.stdout);
    let (head, body) = text.split_once("\r\n\r\n").unwrap_or_else(|| {
        panic!(
            "{protocol} {url}: {}",
            String::from_utf8_lossy(&output.stderr)
        )
    });
    let mut answer = parse(head);
    answer.body = body.to_owned();
    Some(answer)
}

fn parse(head: &str) -> Answer {
    let (line, fields) = head.split_once("\r\n").unwrap_or((head, ""));
    let status = line.split(' ').nth(1).and_then(|s| s.parse().ok());
    let fields = fields.lines().filter_map(|line| line.split_once(':'));
    Answer {
        status: status.unwrap_or_else(|| panic!("a status line: {line:?}")),
        headers: fields
            .map(|(name, value)| (name.to_ascii_lowercase(), value.trim().to_owned()))
            .collect(),
        body: String::new(),
    }
}
