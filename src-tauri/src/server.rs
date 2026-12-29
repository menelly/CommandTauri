/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace
 *
 * Persistent local-network HTTP server for the auto-sync feature. Started
 * once during app setup and runs for the lifetime of the process.
 *
 * Routes:
 *   GET  /healthz       — liveness probe (no auth)
 *   POST /pair          — first-time pairing (one-time pairing_token, only
 *                          accepted while a pairing window is open)
 *   POST /sync          — auth'd peer sync (HMAC-SHA256 over body)
 *
 *   POST /photos        — auth'd photo exchange, answered by the unlocked webview
 *
 * Auth header on /sync and /photos:
 *   X-Chaos-Auth: <peer_id>:<base64(hmac_sha256(shared_secret, body))>
 *
 * The server consults the persistent peer registry (peers.rs) to validate
 * incoming peers and to record liveness signals (last_known_ip, etc.).
 *
 * Data flow for /sync responses: the responder doesn't have direct access
 * to the database (Dexie lives in the webview). The frontend pushes a
 * fresh snapshot via `sync_publish_snapshot` whenever data changes; the
 * server returns the cached snapshot. A snapshot older than five minutes
 * is still served, but is flagged in the response so the caller can
 * choose whether to import it.
 */

use crate::peers::{self, Peer, PeerStore};
use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

const MAX_BODY_BYTES: usize = 32 * 1024 * 1024; // 32 MiB cap on request body
const READ_TIMEOUT: Duration = Duration::from_secs(60);
const WRITE_TIMEOUT: Duration = Duration::from_secs(60);
const PAIRING_WINDOW_SECS: u64 = 120;
/// 📷 How long the webview gets to pick a photo request up (locked or sleeping app: nobody will),
/// and then how long it gets to finish the work.
const PHOTO_PICKUP: Duration = Duration::from_secs(10);
const PHOTO_WORK: Duration = Duration::from_secs(90);

// =============================================================================
// SERVER STATE
// =============================================================================

#[derive(Debug, Clone)]
pub struct CachedSnapshot {
    /// Database export as JSON (whatever the frontend's exportAllData()
    /// produces). The server is opaque to its structure.
    pub data_json: String,
    /// PIN hash this snapshot represents. Used for the cross-PIN mismatch
    /// check on /sync.
    pub pin_hash: String,
    /// Friendly device name from the frontend (typically `os.hostname()`
    /// or a user-overridden label).
    pub device_name: String,
    /// Unix seconds when the snapshot was published.
    pub updated_unix: u64,
}

#[derive(Debug, Clone)]
pub struct PairingWindow {
    pub token: String,
    /// PIN hash under which a successful pair will be recorded. The
    /// frontend captures this when it opens the window so a PIN switch
    /// after-the-fact doesn't accidentally cross-attribute the new peer.
    pub pin_hash: String,
    pub expires_unix: u64,
}

/// One queued incoming-sync payload waiting for the frontend to import.
/// Pushed by handle_sync after auth+pin pass; drained by the
/// `sync_drain_inbox` Tauri command. Bounded to MAX_INBOX_ITEMS so a
/// chatty (or buggy) peer can't grow this unboundedly.
#[derive(Debug, Clone, serde::Serialize)]
pub struct InboxItem {
    /// Whose data this is. Only the same person's unlocked app may take it out: on a shared
    /// computer, whoever logs in next is not always who it was sent to.
    #[serde(skip)]
    pub pin_hash: String,
    pub peer_id: String,
    pub peer_name: String,
    pub data: String,
    pub received_unix: u64,
}

const MAX_INBOX_ITEMS: usize = 16;

/// 📷 What the webview says back about one photo request.
pub enum PhotoReply {
    Taken,
    Answer(Result<String, String>),
}

/// 📷 A photo request waiting for the webview. `data` leaves when it is picked up.
pub struct PhotoRequest {
    pin_hash: String,
    data: Option<String>,
    reply: mpsc::Sender<PhotoReply>,
}

pub struct ServerState {
    pub peer_store: Arc<PeerStore>,
    pub cached_snapshot: Mutex<Option<CachedSnapshot>>,
    pub pairing_window: Mutex<Option<PairingWindow>>,
    /// Bound port — set after the listener actually binds, exposed to
    /// the frontend so it can build QR payloads.
    pub bound_port: Mutex<Option<u16>>,
    /// Incoming-sync data queued for the frontend to import. The /sync
    /// handler can't write to Dexie (database lives in the webview);
    /// instead it parks valid payloads here and notifies the frontend
    /// via a Tauri event so the frontend can drain + import.
    pub inbox: Mutex<Vec<InboxItem>>,
    /// AppHandle for emitting Tauri events from the server thread.
    /// Set by lib.rs after the Tauri builder produces it.
    pub app_handle: Mutex<Option<tauri::AppHandle>>,
    /// 📷 Photo requests from paired devices. The pictures live in the webview's database, so
    /// the connection thread parks the request here, rings the webview, and waits.
    pub photo_requests: Mutex<HashMap<u64, PhotoRequest>>,
    pub next_photo_id: AtomicU64,
}

impl ServerState {
    pub fn new(peer_store: Arc<PeerStore>) -> Self {
        Self {
            peer_store,
            cached_snapshot: Mutex::new(None),
            pairing_window: Mutex::new(None),
            bound_port: Mutex::new(None),
            inbox: Mutex::new(Vec::new()),
            app_handle: Mutex::new(None),
            photo_requests: Mutex::new(HashMap::new()),
            next_photo_id: AtomicU64::new(1),
        }
    }
}

// =============================================================================
// WIRE TYPES
// =============================================================================

/// QR payload for the new persistent-server pair flow.
#[derive(Debug, Serialize, Deserialize)]
pub struct PairQr {
    pub ip: String,
    pub port: u16,
    pub host_peer_id: String,
    pub pairing_token: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct PairRequest {
    pub pairing_token: String,
    pub scanner_peer_id: String,
    pub scanner_device_name: String,
    pub scanner_pin_hash: String,
    /// 32-byte secret (base64) generated by the scanner. Both sides store
    /// it; future /sync requests are HMACed with it.
    pub shared_secret: String,
    /// Port the scanner's persistent server is listening on. Required so
    /// the host can later initiate outbound sync TO the scanner — the
    /// scanner's IP is captured from the TCP peer address when it
    /// connects to /pair, but the persistent listening port is not the
    /// same as the ephemeral outbound port and has to be sent explicitly.
    #[serde(default)]
    pub scanner_port: u16,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct PairResponse {
    pub success: bool,
    pub host_peer_id: String,
    pub host_device_name: String,
    pub host_pin_hash: String,
    pub message: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct SyncRequest {
    pub data: String,
    pub pin_hash: String,
    pub timestamp: u64,
    pub sender_device_name: String,
    /// Port the sender's own server listens on, so we can call it back later. 0 = an older
    /// version that doesn't say; then we keep the port we already know.
    #[serde(default)]
    pub sender_port: u16,
}

/// 📷 Photos travel apart from the big text sync, a few at a time, so a heavy photo can never
/// break the syncing of entries. `data` is JSON that only lib/photo-sync.ts reads.
#[derive(Debug, Serialize, Deserialize)]
pub struct PhotoExchange {
    pub data: String,
    pub pin_hash: String,
    #[serde(default)]
    pub sender_port: u16,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct PhotoExchangeReply {
    pub success: bool,
    /// ok | bad_auth | peer_not_found | bad_body | snapshot_missing | pin_mismatch | asleep | failed:<why>
    pub reason: String,
    pub data: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct SyncResponse {
    pub success: bool,
    /// One of: ok | pin_mismatch | peer_not_found | bad_auth | snapshot_missing
    pub reason: Option<String>,
    pub data: Option<String>,
    pub device_name: Option<String>,
    pub snapshot_age_secs: Option<u64>,
}

// =============================================================================
// PUBLIC API
// =============================================================================

/// Start the persistent server. Returns the bound port so the caller can
/// stash it for QR payload generation. The server runs in a background
/// std::thread (one accept loop) which spawns a fresh thread per connection.
/// We're not under heavy load — at most a handful of connections per minute
/// from the user's own paired devices — so a thread-per-conn model is fine
/// and avoids dragging tokio runtimes through this module.
pub fn spawn_server(state: Arc<ServerState>) -> Result<u16, String> {
    // Try to re-use the previously persisted port so peers don't have to
    // re-pair after every restart.
    let preferred = state.peer_store.self_port().unwrap_or(None);
    let listener = bind_listener(preferred)?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("Failed to read bound port: {}", e))?
        .port();

    state.peer_store.set_self_port(port)?;
    *state.bound_port.lock().map_err(|e| e.to_string())? = Some(port);

    std::thread::Builder::new()
        .name("chaos-sync-accept".into())
        .spawn(move || accept_loop(listener, state))
        .map_err(|e| format!("Failed to spawn server thread: {}", e))?;

    Ok(port)
}

fn bind_listener(preferred: Option<u16>) -> Result<TcpListener, String> {
    if let Some(p) = preferred {
        if let Ok(l) = TcpListener::bind(("0.0.0.0", p)) {
            return Ok(l);
        }
        // Preferred port unavailable — fall through to ephemeral.
    }
    TcpListener::bind("0.0.0.0:0")
        .map_err(|e| format!("Failed to bind sync server: {}", e))
}

fn accept_loop(listener: TcpListener, state: Arc<ServerState>) {
    for incoming in listener.incoming() {
        match incoming {
            Ok(stream) => {
                let state = Arc::clone(&state);
                std::thread::Builder::new()
                    .name("chaos-sync-conn".into())
                    .spawn(move || {
                        if let Err(e) = handle_connection(stream, state) {
                            // Server-side errors don't propagate back to
                            // the user — log and move on.
                            eprintln!("[chaos-sync] connection error: {}", e);
                        }
                    })
                    .ok();
            }
            Err(e) => {
                eprintln!("[chaos-sync] accept error: {}", e);
                // brief backoff on accept errors so we don't spin
                std::thread::sleep(Duration::from_millis(200));
            }
        }
    }
}

// =============================================================================
// CONNECTION HANDLING
// =============================================================================

fn handle_connection(mut stream: TcpStream, state: Arc<ServerState>) -> Result<(), String> {
    stream
        .set_read_timeout(Some(READ_TIMEOUT))
        .map_err(|e| format!("set_read_timeout: {}", e))?;
    stream
        .set_write_timeout(Some(WRITE_TIMEOUT))
        .map_err(|e| format!("set_write_timeout: {}", e))?;

    let peer_addr = stream
        .peer_addr()
        .map_err(|e| format!("peer_addr: {}", e))?;
    let (method, path, headers, body) = read_http_request(&mut stream)?;

    match (method.as_str(), path.as_str()) {
        ("GET", "/healthz") => write_json(&mut stream, 200, &serde_json::json!({"ok": true})),
        ("POST", "/pair") => {
            let resp = handle_pair(&body, peer_addr, &state)?;
            write_json(&mut stream, if resp.success { 200 } else { 400 }, &resp)
        }
        ("POST", "/sync") => {
            let resp = handle_sync(&headers, &body, peer_addr, &state)?;
            // Always 200 — the success flag and reason in the body carry
            // semantics. Returning non-2xx for "wrong PIN" turns into a
            // generic network error on the client and loses the reason.
            write_json(&mut stream, 200, &resp)
        }
        ("POST", "/photos") => {
            let resp = match handle_photos(&headers, &body, peer_addr, &state) {
                Ok(data) => PhotoExchangeReply { success: true, reason: "ok".into(), data: Some(data) },
                Err(reason) => PhotoExchangeReply { success: false, reason, data: None },
            };
            write_json(&mut stream, 200, &resp)
        }
        _ => write_json(
            &mut stream,
            404,
            &serde_json::json!({"error": "not found"}),
        ),
    }
}

fn read_http_request(
    stream: &mut TcpStream,
) -> Result<(String, String, Vec<(String, String)>, Vec<u8>), String> {
    let mut buf = Vec::with_capacity(4096);
    let mut tmp = [0u8; 8192];
    let mut header_end: Option<usize> = None;

    while header_end.is_none() {
        let n = stream
            .read(&mut tmp)
            .map_err(|e| format!("read headers: {}", e))?;
        if n == 0 {
            return Err("client closed before sending headers".into());
        }
        buf.extend_from_slice(&tmp[..n]);
        header_end = buf.windows(4).position(|w| w == b"\r\n\r\n").map(|i| i + 4);
        if buf.len() > MAX_BODY_BYTES + 4096 {
            return Err("header section too large".into());
        }
    }
    let header_end = header_end.unwrap();

    let header_text = std::str::from_utf8(&buf[..header_end - 4])
        .map_err(|e| format!("non-utf8 headers: {}", e))?;
    let mut lines = header_text.split("\r\n");
    let request_line = lines.next().ok_or("empty request")?;
    let mut parts = request_line.split_whitespace();
    let method = parts.next().ok_or("missing method")?.to_uppercase();
    let path = parts.next().ok_or("missing path")?.to_string();

    let mut headers: Vec<(String, String)> = Vec::new();
    let mut content_length: usize = 0;
    for line in lines {
        if line.is_empty() {
            continue;
        }
        if let Some(colon) = line.find(':') {
            let name = line[..colon].trim().to_lowercase();
            let value = line[colon + 1..].trim().to_string();
            if name == "content-length" {
                content_length = value.parse().unwrap_or(0);
            }
            headers.push((name, value));
        }
    }

    if content_length > MAX_BODY_BYTES {
        return Err(format!("body too large ({} bytes)", content_length));
    }

    let mut body = buf[header_end..].to_vec();
    while body.len() < content_length {
        let n = stream
            .read(&mut tmp)
            .map_err(|e| format!("read body: {}", e))?;
        if n == 0 {
            return Err("client closed mid-body".into());
        }
        body.extend_from_slice(&tmp[..n]);
    }
    body.truncate(content_length);

    Ok((method, path, headers, body))
}

fn write_json<T: Serialize>(stream: &mut TcpStream, status: u16, body: &T) -> Result<(), String> {
    let payload = serde_json::to_vec(body).map_err(|e| format!("serialize response: {}", e))?;
    let status_text = match status {
        200 => "OK",
        400 => "Bad Request",
        401 => "Unauthorized",
        404 => "Not Found",
        _ => "Error",
    };
    let header = format!(
        "HTTP/1.1 {} {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        status,
        status_text,
        payload.len()
    );
    stream
        .write_all(header.as_bytes())
        .map_err(|e| format!("write headers: {}", e))?;
    stream
        .write_all(&payload)
        .map_err(|e| format!("write body: {}", e))?;
    Ok(())
}

// =============================================================================
// /pair
// =============================================================================

fn handle_pair(body: &[u8], peer_addr: SocketAddr, state: &ServerState) -> Result<PairResponse, String> {
    let req: PairRequest = match serde_json::from_slice(body) {
        Ok(r) => r,
        Err(e) => {
            return Ok(PairResponse {
                success: false,
                host_peer_id: String::new(),
                host_device_name: String::new(),
                host_pin_hash: String::new(),
                message: Some(format!("Bad pair payload: {}", e)),
            });
        }
    };

    let now = now_unix();

    // Verify pairing window is open and token matches. Take the lock briefly,
    // copy what we need, drop it before any heavy work.
    let (window_pin_hash, window_token) = {
        let mut guard = state.pairing_window.lock().map_err(|e| e.to_string())?;
        match guard.as_ref() {
            Some(w) if w.expires_unix >= now => (w.pin_hash.clone(), w.token.clone()),
            Some(_) => {
                *guard = None;
                return Ok(PairResponse {
                    success: false,
                    host_peer_id: String::new(),
                    host_device_name: String::new(),
                    host_pin_hash: String::new(),
                    message: Some("Pairing window expired. Reopen it on the host device.".into()),
                });
            }
            None => {
                return Ok(PairResponse {
                    success: false,
                    host_peer_id: String::new(),
                    host_device_name: String::new(),
                    host_pin_hash: String::new(),
                    message: Some("No pairing window is open.".into()),
                });
            }
        }
    };

    if !constant_time_eq(window_token.as_bytes(), req.pairing_token.as_bytes()) {
        return Ok(PairResponse {
            success: false,
            host_peer_id: String::new(),
            host_device_name: String::new(),
            host_pin_hash: String::new(),
            message: Some("Pairing token did not match.".into()),
        });
    }

    if !constant_time_eq(window_pin_hash.as_bytes(), req.scanner_pin_hash.as_bytes()) {
        return Ok(PairResponse {
            success: false,
            host_peer_id: String::new(),
            host_device_name: String::new(),
            host_pin_hash: String::new(),
            message: Some("Both devices must be signed in as the same family member to pair.".into()),
        });
    }

    // Persist the new peer. Capture the scanner's IP from the TCP
    // connection so the host can initiate outbound sync immediately;
    // port comes from the request body since the ephemeral outbound
    // port we see on this connection is NOT the persistent listening
    // port we'd want to call back on.
    let peer = Peer {
        peer_id: req.scanner_peer_id.clone(),
        peer_name: req.scanner_device_name.clone(),
        shared_secret: req.shared_secret.clone(),
        pin_hash: window_pin_hash.clone(),
        last_known_ip: peer_addr.ip().to_string(),
        last_known_port: req.scanner_port,
        last_seen_unix: now,
        last_synced_unix: 0,
        consecutive_failures: 0,
        first_failure_unix: 0,
    };
    state.peer_store.upsert(peer)?;

    // Pairing window is single-use.
    *state.pairing_window.lock().map_err(|e| e.to_string())? = None;

    let host_peer_id = state.peer_store.self_peer_id()?;
    let host_device_name = hostname_string();

    Ok(PairResponse {
        success: true,
        host_peer_id,
        host_device_name,
        host_pin_hash: window_pin_hash,
        message: None,
    })
}

// =============================================================================
// /sync
// =============================================================================

fn handle_sync(
    headers: &[(String, String)],
    body: &[u8],
    peer_addr: SocketAddr,
    state: &ServerState,
) -> Result<SyncResponse, String> {
    let auth = headers
        .iter()
        .find(|(k, _)| k == "x-chaos-auth")
        .map(|(_, v)| v.clone())
        .unwrap_or_default();

    let (peer_id, mac_b64) = match auth.split_once(':') {
        Some((p, m)) => (p.to_string(), m.to_string()),
        None => {
            return Ok(SyncResponse {
                success: false,
                reason: Some("bad_auth".into()),
                data: None,
                device_name: None,
                snapshot_age_secs: None,
            });
        }
    };

    let peer = match state.peer_store.find(&peer_id)? {
        Some(p) => p,
        None => {
            return Ok(SyncResponse {
                success: false,
                reason: Some("peer_not_found".into()),
                data: None,
                device_name: None,
                snapshot_age_secs: None,
            });
        }
    };

    if !verify_hmac(&peer.shared_secret, body, &mac_b64) {
        return Ok(SyncResponse {
            success: false,
            reason: Some("bad_auth".into()),
            data: None,
            device_name: None,
            snapshot_age_secs: None,
        });
    }

    let req: SyncRequest = match serde_json::from_slice(body) {
        Ok(r) => r,
        Err(e) => {
            return Ok(SyncResponse {
                success: false,
                reason: Some(format!("bad_body:{}", e)),
                data: None,
                device_name: None,
                snapshot_age_secs: None,
            });
        }
    };

    // Snapshot must exist AND match the pin scope of the request. If the
    // host's frontend hasn't pushed a snapshot yet (cold start, hasn't
    // unlocked their PIN, etc.), we report the situation honestly rather
    // than handing back stale data from a different family member.
    let snapshot = state
        .cached_snapshot
        .lock()
        .map_err(|e| e.to_string())?
        .clone();

    let snapshot = match snapshot {
        Some(s) => s,
        None => {
            return Ok(SyncResponse {
                success: false,
                reason: Some("snapshot_missing".into()),
                data: None,
                device_name: None,
                snapshot_age_secs: None,
            });
        }
    };

    if !constant_time_eq(snapshot.pin_hash.as_bytes(), req.pin_hash.as_bytes()) {
        return Ok(SyncResponse {
            success: false,
            reason: Some("pin_mismatch".into()),
            data: None,
            device_name: Some(snapshot.device_name),
            snapshot_age_secs: None,
        });
    }

    // Finally — peer is authenticated, PIN matches. Record liveness.
    let now = now_unix();
    state
        .peer_store
        .record_seen(&peer_id, &peer_addr.ip().to_string(), req.sender_port, now)?;
    state.peer_store.record_success(&peer_id, now)?;

    // Park the caller's data in the inbox so the frontend can import it.
    // The frontend can't be called synchronously from this thread (the
    // database lives in the webview), so we drop the bytes into a
    // bounded queue and ping the frontend via a Tauri event. The
    // response we return reflects our snapshot at the time of receipt;
    // the next sync from this peer (or any other) will return the
    // newly-merged data once the frontend has imported.
    {
        let mut inbox = state.inbox.lock().map_err(|e| e.to_string())?;
        if inbox.len() >= MAX_INBOX_ITEMS {
            // Drop the oldest to make room — we'd rather lose stale
            // queued data than silently fail an active peer.
            inbox.remove(0);
        }
        inbox.push(InboxItem {
            pin_hash: req.pin_hash,
            peer_id: peer_id.clone(),
            peer_name: peer.peer_name.clone(),
            data: req.data,
            received_unix: now,
        });
    }
    if let Ok(handle_guard) = state.app_handle.lock() {
        if let Some(handle) = handle_guard.as_ref() {
            // Fire-and-forget — frontend listens on this event name and
            // calls sync_drain_inbox to pull the data out.
            use tauri::Emitter;
            let _ = handle.emit("chaos:sync-data-received", &peer_id);
        }
    }

    let age = now.saturating_sub(snapshot.updated_unix);

    Ok(SyncResponse {
        success: true,
        reason: Some("ok".into()),
        data: Some(snapshot.data_json),
        device_name: Some(snapshot.device_name),
        snapshot_age_secs: Some(age),
    })
}

// =============================================================================
// 📷 /photos
// =============================================================================

/// Same door rules as /sync: a paired device, a good signature, the same PIN. Err = the reason word.
fn handle_photos(
    headers: &[(String, String)],
    body: &[u8],
    peer_addr: SocketAddr,
    state: &ServerState,
) -> Result<String, String> {
    let (peer_id, mac) = headers
        .iter()
        .find(|(k, _)| k == "x-chaos-auth")
        .and_then(|(_, v)| v.split_once(':'))
        .ok_or("bad_auth")?;
    let peer = state.peer_store.find(peer_id)?.ok_or("peer_not_found")?;
    if !verify_hmac(&peer.shared_secret, body, mac) {
        return Err("bad_auth".into());
    }
    let req: PhotoExchange = serde_json::from_slice(body).map_err(|_| "bad_body")?;
    let unlocked_pin = state
        .cached_snapshot
        .lock()
        .map_err(|e| e.to_string())?
        .as_ref()
        .map(|s| s.pin_hash.clone())
        .ok_or("snapshot_missing")?;
    if !constant_time_eq(unlocked_pin.as_bytes(), req.pin_hash.as_bytes()) {
        return Err("pin_mismatch".into());
    }
    state
        .peer_store
        .record_seen(peer_id, &peer_addr.ip().to_string(), req.sender_port, now_unix())?;
    ask_webview_for_photos(state, req.data, req.pin_hash, PHOTO_PICKUP, PHOTO_WORK)
}

fn ask_webview_for_photos(
    state: &ServerState,
    data: String,
    pin_hash: String,
    pickup: Duration,
    work: Duration,
) -> Result<String, String> {
    let id = state.next_photo_id.fetch_add(1, Ordering::Relaxed);
    let (tx, rx) = mpsc::channel();
    state
        .photo_requests
        .lock()
        .map_err(|e| e.to_string())?
        .insert(id, PhotoRequest { pin_hash, data: Some(data), reply: tx });
    // Only the number rides on the event; the webview fetches the (possibly large) request itself.
    if let Ok(guard) = state.app_handle.lock() {
        if let Some(handle) = guard.as_ref() {
            use tauri::Emitter;
            let _ = handle.emit("chaos:photos-request", id);
        }
    }
    let result = match rx.recv_timeout(pickup) {
        Err(_) => Err("asleep".to_string()),
        Ok(PhotoReply::Answer(a)) => a,
        Ok(PhotoReply::Taken) => match rx.recv_timeout(work) {
            Ok(PhotoReply::Answer(a)) => a,
            _ => Err("failed:took too long".into()),
        },
    };
    state.photo_requests.lock().map_err(|e| e.to_string())?.remove(&id);
    result
}

/// The webview picks a request up. None = already gone (it took too long, or was taken), or it's
/// for a different person than the one who's unlocked.
pub fn take_photo_request(state: &ServerState, id: u64, pin_hash: &str) -> Result<Option<String>, String> {
    let mut waiting = state.photo_requests.lock().map_err(|e| e.to_string())?;
    let Some(req) = waiting.get_mut(&id).filter(|r| r.pin_hash == pin_hash) else { return Ok(None) };
    let data = req.data.take();
    if data.is_some() {
        let _ = req.reply.send(PhotoReply::Taken);
    }
    Ok(data)
}

pub fn answer_photo_request(state: &ServerState, id: u64, ok: bool, data: String) -> Result<(), String> {
    if let Some(req) = state.photo_requests.lock().map_err(|e| e.to_string())?.remove(&id) {
        let _ = req.reply.send(PhotoReply::Answer(if ok { Ok(data) } else { Err(format!("failed:{}", data)) }));
    }
    Ok(())
}

// =============================================================================
// HELPERS
// =============================================================================

fn verify_hmac(secret_b64: &str, body: &[u8], mac_b64: &str) -> bool {
    use base64::{engine::general_purpose::STANDARD, Engine as _};
    use hmac::{Hmac, Mac};
    use sha2::Sha256;

    let secret = match STANDARD.decode(secret_b64) {
        Ok(s) => s,
        Err(_) => return false,
    };
    let claimed_mac = match STANDARD.decode(mac_b64) {
        Ok(m) => m,
        Err(_) => return false,
    };

    let mut mac = match <Hmac<Sha256> as Mac>::new_from_slice(&secret) {
        Ok(m) => m,
        Err(_) => return false,
    };
    mac.update(body);
    mac.verify_slice(&claimed_mac).is_ok()
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    use subtle::ConstantTimeEq;
    if a.len() != b.len() {
        return false;
    }
    a.ct_eq(b).into()
}

fn now_unix() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

pub fn hostname_string() -> String {
    let raw = hostname::get()
        .map(|h| h.to_string_lossy().to_string())
        .unwrap_or_default();

    // Android typically returns "localhost" because the system hostname
    // isn't set; that's the worst possible default for a peer name in a
    // multi-device sync UI. Substitute a platform-flavored placeholder
    // so users get something rename-friendly out of the box.
    if raw.is_empty() || raw == "localhost" {
        if cfg!(target_os = "android") {
            return "Android Device".to_string();
        } else if cfg!(target_os = "ios") {
            return "iOS Device".to_string();
        } else if cfg!(target_os = "windows") {
            return "Windows Device".to_string();
        } else if cfg!(target_os = "macos") {
            return "Mac Device".to_string();
        } else {
            return "My Device".to_string();
        }
    }
    raw
}

// =============================================================================
// PAIRING WINDOW + SNAPSHOT (Tauri commands consume these helpers)
// =============================================================================

pub fn open_pairing_window(state: &ServerState, pin_hash: String) -> Result<PairQr, String> {
    let port = state
        .bound_port
        .lock()
        .map_err(|e| e.to_string())?
        .ok_or("Sync server is not running yet")?;
    let token = peers::generate_pairing_token();

    let window = PairingWindow {
        token: token.clone(),
        pin_hash,
        expires_unix: now_unix() + PAIRING_WINDOW_SECS,
    };
    *state.pairing_window.lock().map_err(|e| e.to_string())? = Some(window);

    let host_peer_id = state.peer_store.self_peer_id()?;
    let ip = local_ip()?;

    Ok(PairQr {
        ip,
        port,
        host_peer_id,
        pairing_token: token,
    })
}

pub fn close_pairing_window(state: &ServerState) -> Result<(), String> {
    *state.pairing_window.lock().map_err(|e| e.to_string())? = None;
    Ok(())
}

pub fn publish_snapshot(state: &ServerState, snap: CachedSnapshot) -> Result<(), String> {
    *state.cached_snapshot.lock().map_err(|e| e.to_string())? = Some(snap);
    Ok(())
}

/// Drain and return all queued incoming-sync items. The frontend calls
/// this on startup (in case items piled up while it wasn't listening)
/// and again on every "chaos:sync-data-received" event.
pub fn drain_inbox(state: &ServerState, pin_hash: &str) -> Result<Vec<InboxItem>, String> {
    let mut inbox = state.inbox.lock().map_err(|e| e.to_string())?;
    let (theirs, others) = inbox.drain(..).partition(|i| i.pin_hash == pin_hash);
    *inbox = others;
    Ok(theirs)
}

fn local_ip() -> Result<String, String> {
    let socket = std::net::UdpSocket::bind("0.0.0.0:0")
        .map_err(|e| format!("Failed to bind UDP socket: {}", e))?;
    socket
        .connect("8.8.8.8:80")
        .map_err(|e| format!("Failed to determine local IP: {}", e))?;
    let addr = socket
        .local_addr()
        .map_err(|e| format!("Failed to get local address: {}", e))?;
    Ok(addr.ip().to_string())
}

// =============================================================================
// 🧪 TESTS — a real listener on a real port, called the way a paired device would
// =============================================================================

#[cfg(test)]
mod tests {
    use super::*;

    const SECRET: &str = "c2VjcmV0LXNlY3JldC1zZWNyZXQtc2VjcmV0LTEyMzQ="; // made up

    fn home(tag: &str) -> (Arc<ServerState>, u16) {
        let dir = std::env::temp_dir().join(format!("chaos-photos-{}-{}", tag, std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let state = Arc::new(ServerState::new(Arc::new(PeerStore::load(&dir).unwrap())));
        state.peer_store.upsert(Peer {
            peer_id: "phone".into(), peer_name: "Phone".into(), shared_secret: SECRET.into(), pin_hash: "pin".into(),
            last_known_ip: "127.0.0.1".into(), last_known_port: 4242, last_seen_unix: 0, last_synced_unix: 0,
            consecutive_failures: 0, first_failure_unix: 0,
        }).unwrap();
        publish_snapshot(&state, CachedSnapshot { data_json: "{}".into(), pin_hash: "pin".into(), device_name: "PC".into(), updated_unix: 0 }).unwrap();
        let port = spawn_server(Arc::clone(&state)).unwrap();
        (state, port)
    }

    fn sign(body: &[u8]) -> String {
        use base64::{engine::general_purpose::STANDARD, Engine as _};
        use hmac::{Hmac, Mac};
        let mut m = <Hmac<sha2::Sha256> as Mac>::new_from_slice(&STANDARD.decode(SECRET).unwrap()).unwrap();
        m.update(body);
        STANDARD.encode(m.finalize().into_bytes())
    }

    fn call(port: u16, path: &str, body: String, auth: Option<String>) -> serde_json::Value {
        let auth = auth.unwrap_or_else(|| format!("phone:{}", sign(body.as_bytes())));
        let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
        s.write_all(format!("POST {} HTTP/1.1\r\nX-Chaos-Auth: {}\r\nContent-Length: {}\r\n\r\n{}", path, auth, body.len(), body).as_bytes()).unwrap();
        let mut out = String::new();
        s.read_to_string(&mut out).unwrap();
        serde_json::from_str(out.split("\r\n\r\n").nth(1).unwrap()).unwrap()
    }

    fn photos(data: &str, pin: &str) -> String {
        serde_json::to_string(&PhotoExchange { data: data.into(), pin_hash: pin.into(), sender_port: 0 }).unwrap()
    }

    /// Stands in for the unlocked webview: takes the first request and answers it.
    fn webview(state: &Arc<ServerState>, ok: bool) -> std::thread::JoinHandle<String> {
        let state = Arc::clone(state);
        std::thread::spawn(move || loop {
            assert!(take_photo_request(&state, 1, "someone else").unwrap().is_none(), "only the person it's for");
            if let Some(d) = take_photo_request(&state, 1, "pin").unwrap() {
                assert!(take_photo_request(&state, 1, "pin").unwrap().is_none(), "a request is taken once");
                answer_photo_request(&state, 1, ok, "the answer".into()).unwrap();
                return d;
            }
            std::thread::sleep(Duration::from_millis(5));
        })
    }

    #[test]
    fn a_photo_message_reaches_the_webview_and_its_answer_comes_back() {
        let (state, port) = home("ok");
        let w = webview(&state, true);
        let big = "x".repeat(9 * 1024 * 1024);
        let r = call(port, "/photos", photos(&big, "pin"), None);
        assert_eq!((r["success"].as_bool(), r["data"].as_str()), (Some(true), Some("the answer")));
        assert_eq!(w.join().unwrap().len(), big.len());
        assert!(state.photo_requests.lock().unwrap().is_empty());
    }

    #[test]
    fn a_webview_problem_is_told_not_hidden() {
        let (state, port) = home("bad");
        let w = webview(&state, false);
        let r = call(port, "/photos", photos("hi", "pin"), None);
        assert_eq!((r["success"].as_bool(), r["reason"].as_str()), (Some(false), Some("failed:the answer")));
        w.join().unwrap();
    }

    #[test]
    fn strangers_bad_signatures_and_other_pins_never_reach_the_webview() {
        let (state, port) = home("no");
        let body = photos("hi", "pin");
        assert_eq!(call(port, "/photos", body.clone(), Some("".into()))["reason"], "bad_auth");
        assert_eq!(call(port, "/photos", body.clone(), Some(format!("stranger:{}", sign(body.as_bytes()))))["reason"], "peer_not_found");
        assert_eq!(call(port, "/photos", body, Some(format!("phone:{}", sign(b"other"))))["reason"], "bad_auth");
        assert_eq!(call(port, "/photos", photos("hi", "someone else"), None)["reason"], "pin_mismatch");
        assert_eq!(state.next_photo_id.load(Ordering::Relaxed), 1, "nothing was ever announced");
    }

    #[test]
    fn a_locked_app_says_asleep_and_leaves_nothing_waiting() {
        let (state, _) = home("asleep");
        let r = ask_webview_for_photos(&state, "hi".into(), "pin".into(), Duration::from_millis(30), Duration::from_millis(30));
        assert_eq!(r, Err("asleep".into()));
        assert!(state.photo_requests.lock().unwrap().is_empty());
    }

    #[test]
    fn a_sync_keeps_the_port_we_can_call_back_on() {
        let (state, port) = home("port");
        let sync = |p: &str| format!(r#"{{"data":"{{}}","pin_hash":"pin","timestamp":1,"sender_device_name":"Phone"{}}}"#, p);
        let known = |s: &Arc<ServerState>| s.peer_store.find("phone").unwrap().unwrap().last_known_port;
        assert_eq!(call(port, "/sync", sync(""), None)["reason"], "ok"); // an older phone that doesn't say
        assert_eq!(known(&state), 4242);
        assert_eq!(call(port, "/sync", sync(r#","sender_port":5151"#), None)["reason"], "ok");
        assert_eq!(known(&state), 5151);
        assert!(drain_inbox(&state, "the next person to log in").unwrap().is_empty(), "not theirs");
        assert_eq!(drain_inbox(&state, "pin").unwrap().len(), 2, "still waiting for who it was sent to");
        assert!(drain_inbox(&state, "pin").unwrap().is_empty());
    }
}
