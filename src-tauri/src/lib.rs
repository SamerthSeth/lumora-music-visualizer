mod meko;

use std::collections::VecDeque;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{
    Arc, Mutex, OnceLock,
    atomic::{AtomicU32, Ordering},
};
use std::thread;
use std::time::{Duration, Instant};

use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use rand::RngCore;
use reqwest::blocking::Client;
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use url::Url;

use wasapi::{AudioClient, DeviceEnumerator, Direction, SampleType, StreamMode, initialize_mta};

const SPOTIFY_CLIENT_ID: &str = "b8f0aa88b2664eec816b890432771699";
const SPOTIFY_REDIRECT_URI: &str = "http://127.0.0.1:43821/callback";
const SPOTIFY_SCOPES: &str = "user-read-playback-state user-read-currently-playing user-modify-playback-state user-library-read user-library-modify";

// Audio filter settings. Filter coefficients use the active device's mix rate.
const BASS_CUTOFF: f32 = 250.0;
const MID_CUTOFF: f32 = 4_000.0;

static AUDIO_LEVEL: OnceLock<Arc<AtomicU32>> = OnceLock::new();
static BASS_LEVEL: OnceLock<Arc<AtomicU32>> = OnceLock::new();
static MID_LEVEL: OnceLock<Arc<AtomicU32>> = OnceLock::new();
static TREBLE_LEVEL: OnceLock<Arc<AtomicU32>> = OnceLock::new();
static AUDIO_STARTED: OnceLock<()> = OnceLock::new();

static SPOTIFY_PENDING: OnceLock<Mutex<Option<(String, String)>>> = OnceLock::new();
static SPOTIFY_TOKENS: OnceLock<Mutex<Option<SpotifyTokens>>> = OnceLock::new();
static SPOTIFY_STATUS: OnceLock<Mutex<String>> = OnceLock::new();

struct SpotifyTokens {
    access_token: String,
    refresh_token: Option<String>,
    expires_at: Instant,
}

#[derive(Serialize)]
struct SpotifyTrack {
    id: Option<String>,
    is_playing: bool,
    title: String,
    artists: String,
    album: String,
    album_image: Option<String>,
    progress_ms: Option<u64>,
    duration_ms: Option<u64>,
    spotify_url: Option<String>,
    volume_percent: Option<u8>,
}

#[derive(Serialize)]
struct AudioBands {
    bass: f32,
    mids: f32,
    treble: f32,
}

fn atomic_audio_state(state: &OnceLock<Arc<AtomicU32>>) -> Arc<AtomicU32> {
    state
        .get_or_init(|| Arc::new(AtomicU32::new(0.0_f32.to_bits())))
        .clone()
}

fn audio_level_state() -> Arc<AtomicU32> {
    atomic_audio_state(&AUDIO_LEVEL)
}

fn bass_state() -> Arc<AtomicU32> {
    atomic_audio_state(&BASS_LEVEL)
}

fn mid_state() -> Arc<AtomicU32> {
    atomic_audio_state(&MID_LEVEL)
}

fn treble_state() -> Arc<AtomicU32> {
    atomic_audio_state(&TREBLE_LEVEL)
}

fn read_level(state: &Arc<AtomicU32>) -> f32 {
    f32::from_bits(state.load(Ordering::Relaxed))
}

fn store_level(state: &Arc<AtomicU32>, value: f32) {
    state.store(value.clamp(0.0, 1.0).to_bits(), Ordering::Relaxed);
}

fn decode_audio_sample(
    bytes: &[u8],
    sample_type: SampleType,
    bits: u16,
    valid_bits: u16,
) -> Option<f32> {
    match sample_type {
        SampleType::Float if bits == 32 && bytes.len() == 4 => {
            let sample = f32::from_le_bytes(bytes.try_into().ok()?);
            sample.is_finite().then_some(sample.clamp(-1.0, 1.0))
        }
        SampleType::Int => {
            let valid_bits = if valid_bits == 0 || valid_bits > bits {
                bits
            } else {
                valid_bits
            };
            if valid_bits == 0 {
                return None;
            }

            let (container_bits, signed) = match bits {
                8 if bytes.len() == 1 => (8, i32::from(bytes[0]) - 128),
                16 if bytes.len() == 2 => {
                    (16, i32::from(i16::from_le_bytes(bytes.try_into().ok()?)))
                }
                24 if bytes.len() == 3 => {
                    let raw = u32::from(bytes[0])
                        | (u32::from(bytes[1]) << 8)
                        | (u32::from(bytes[2]) << 16);
                    let extended = if raw & 0x0080_0000 != 0 {
                        raw | 0xff00_0000
                    } else {
                        raw
                    };
                    (24, extended as i32)
                }
                32 if bytes.len() == 4 => (32, i32::from_le_bytes(bytes.try_into().ok()?)),
                _ => return None,
            };

            // WAVEFORMATEXTENSIBLE PCM stores valid bits left-aligned in its container.
            let normalized = signed >> (container_bits - valid_bits);
            let scale = (1_i64 << (valid_bits - 1)) as f32;
            Some((normalized as f32 / scale).clamp(-1.0, 1.0))
        }
        _ => None,
    }
}

fn spotify_pending() -> &'static Mutex<Option<(String, String)>> {
    SPOTIFY_PENDING.get_or_init(|| Mutex::new(None))
}

fn spotify_tokens() -> &'static Mutex<Option<SpotifyTokens>> {
    SPOTIFY_TOKENS.get_or_init(|| Mutex::new(None))
}

fn spotify_status() -> &'static Mutex<String> {
    SPOTIFY_STATUS.get_or_init(|| Mutex::new("Disconnected".to_string()))
}

fn set_spotify_status(value: &str) {
    if let Ok(mut status) = spotify_status().lock() {
        *status = value.to_string();
    }
}

#[tauri::command]
fn get_audio_level() -> f32 {
    read_level(&audio_level_state())
}

#[tauri::command]
fn get_audio_bands() -> AudioBands {
    AudioBands {
        bass: read_level(&bass_state()),
        mids: read_level(&mid_state()),
        treble: read_level(&treble_state()),
    }
}

#[tauri::command]
fn start_audio_capture() -> Result<String, String> {
    if AUDIO_STARTED.get().is_some() {
        return Ok("Audio capture is already running".to_string());
    }

    let level = audio_level_state();
    let bass = bass_state();
    let mids = mid_state();
    let treble = treble_state();

    AUDIO_STARTED
        .set(())
        .map_err(|_| "Audio capture is already running".to_string())?;

    thread::Builder::new()
        .name("lumora-audio-capture".to_string())
        .spawn(move || {
            if let Err(error) =
                capture_audio(level.clone(), bass.clone(), mids.clone(), treble.clone())
            {
                eprintln!("Lumora audio capture error: {error}");
                store_level(&level, 0.0);
                store_level(&bass, 0.0);
                store_level(&mids, 0.0);
                store_level(&treble, 0.0);
            }
        })
        .map_err(|error| "Could not start audio thread: ".to_string() + &error.to_string())?;

    Ok("Audio capture started".to_string())
}

fn capture_audio(
    level: Arc<AtomicU32>,
    bass_output: Arc<AtomicU32>,
    mids_output: Arc<AtomicU32>,
    treble_output: Arc<AtomicU32>,
) -> Result<(), String> {
    let com_result = initialize_mta();

    if com_result.is_err() {
        return Err(format!("COM initialization failed: {com_result:?}"));
    }

    let enumerator =
        DeviceEnumerator::new().map_err(|e| format!("Device enumeration failed: {e}"))?;

    let device = enumerator
        .get_default_device(Direction::Render)
        .map_err(|e| format!("Could not find playback device: {e}"))?;

    let mut client: AudioClient = device
        .get_iaudioclient()
        .map_err(|e| format!("Could not open playback device: {e}"))?;

    let format = client
        .get_mixformat()
        .map_err(|e| format!("Could not read audio format: {e}"))?;
    let sample_type = format
        .get_subformat()
        .map_err(|e| format!("Unsupported playback sample format: {e}"))?;
    let bits_per_sample = format.get_bitspersample();
    let valid_bits_per_sample = format.get_validbitspersample();
    let bytes_per_sample = usize::from(bits_per_sample).div_ceil(8);
    let channels = usize::from(format.get_nchannels());
    let block_align = format.get_blockalign() as usize;
    let sample_bytes_per_frame = bytes_per_sample.saturating_mul(channels);
    let sample_rate = format.get_samplespersec() as f32;

    if bytes_per_sample == 0
        || bytes_per_sample > 4
        || channels == 0
        || block_align < sample_bytes_per_frame
        || sample_rate <= 0.0
    {
        return Err(format!("Unsupported playback format: {format:?}"));
    }
    if sample_type == SampleType::Float && bits_per_sample != 32 {
        return Err(format!("Unsupported float playback format: {format:?}"));
    }
    if sample_type == SampleType::Int && !matches!(bits_per_sample, 8 | 16 | 24 | 32) {
        return Err(format!("Unsupported PCM playback format: {format:?}"));
    }

    let (_, minimum_period) = client
        .get_device_period()
        .map_err(|e| format!("Could not read device period: {e}"))?;

    let mode = StreamMode::EventsShared {
        autoconvert: false,
        buffer_duration_hns: minimum_period,
    };

    client
        .initialize_client(&format, Direction::Capture, mode, None)
        .map_err(|e| format!("Could not initialize loopback capture: {e}"))?;

    let event = client
        .set_get_eventhandle()
        .map_err(|e| format!("Could not create audio event: {e}"))?;

    let capture = client
        .get_audiocaptureclient()
        .map_err(|e| format!("Could not open capture stream: {e}"))?;

    let mut buffer = VecDeque::<u8>::new();

    client
        .start_stream()
        .map_err(|e| format!("Could not start audio stream: {e}"))?;

    // One-pole low-pass filters split the audio into three frequency regions.
    let bass_alpha = 1.0 - (-std::f32::consts::TAU * BASS_CUTOFF / sample_rate).exp();
    let mid_alpha = 1.0 - (-std::f32::consts::TAU * MID_CUTOFF / sample_rate).exp();

    let mut bass_filters = vec![0.0_f32; channels];
    let mut mid_filters = vec![0.0_f32; channels];

    loop {
        event
            .wait_for_event(200_000)
            .map_err(|e| format!("Audio event failed: {e}"))?;

        capture
            .read_from_device_to_deque(&mut buffer)
            .map_err(|e| format!("Audio read failed: {e}"))?;

        let mut total_energy = 0.0_f64;
        let mut bass_energy = 0.0_f64;
        let mut mids_energy = 0.0_f64;
        let mut treble_energy = 0.0_f64;
        let mut sample_count = 0_u64;

        while buffer.len() >= block_align {
            for channel in 0..channels {
                let mut bytes = [0_u8; 4];
                for byte in bytes.iter_mut().take(bytes_per_sample) {
                    *byte = buffer.pop_front().unwrap();
                }

                let Some(sample) = decode_audio_sample(
                    &bytes[..bytes_per_sample],
                    sample_type,
                    bits_per_sample,
                    valid_bits_per_sample,
                ) else {
                    continue;
                };

                // Keep channels independent so interleaving does not halve the filter's
                // effective sample rate or distort its bass response.
                bass_filters[channel] += bass_alpha * (sample - bass_filters[channel]);
                mid_filters[channel] += mid_alpha * (sample - mid_filters[channel]);

                let bass_sample = bass_filters[channel];
                let mid_sample = mid_filters[channel] - bass_filters[channel];
                let treble_sample = sample - mid_filters[channel];

                total_energy += (sample as f64).powi(2);
                bass_energy += (bass_sample as f64).powi(2);
                mids_energy += (mid_sample as f64).powi(2);
                treble_energy += (treble_sample as f64).powi(2);
                sample_count += 1;
            }

            for _ in sample_bytes_per_frame..block_align {
                let _ = buffer.pop_front();
            }
        }

        if sample_count > 0 {
            let count = sample_count as f64;

            let rms = (total_energy / count).sqrt() as f32;
            let bass_rms = (bass_energy / count).sqrt() as f32;
            let mids_rms = (mids_energy / count).sqrt() as f32;
            let treble_rms = (treble_energy / count).sqrt() as f32;

            store_level(&level, rms * 3.0);
            store_level(&bass_output, bass_rms * 6.0);
            store_level(&mids_output, mids_rms * 6.0);
            store_level(&treble_output, treble_rms * 6.0);
        } else {
            store_level(&level, 0.0);
            store_level(&bass_output, 0.0);
            store_level(&mids_output, 0.0);
            store_level(&treble_output, 0.0);
        }
    }
}

#[tauri::command]
fn begin_spotify_auth() -> Result<String, String> {
    let mut verifier_bytes = [0u8; 64];
    let mut state_bytes = [0u8; 32];

    rand::thread_rng().fill_bytes(&mut verifier_bytes);
    rand::thread_rng().fill_bytes(&mut state_bytes);

    let verifier = URL_SAFE_NO_PAD.encode(verifier_bytes);
    let state = URL_SAFE_NO_PAD.encode(state_bytes);

    let challenge_hash = Sha256::digest(verifier.as_bytes());
    let challenge = URL_SAFE_NO_PAD.encode(challenge_hash);

    {
        let mut pending = spotify_pending()
            .lock()
            .map_err(|_| "Spotify authentication state is unavailable")?;
        *pending = Some((verifier, state.clone()));
    }

    set_spotify_status("Waiting for Spotify login");

    let listener = TcpListener::bind("127.0.0.1:43821")
        .map_err(|e| format!("Could not start Spotify callback listener: {e}"))?;

    listener
        .set_nonblocking(true)
        .map_err(|e| format!("Could not configure callback listener: {e}"))?;

    thread::Builder::new()
        .name("lumora-spotify-callback".to_string())
        .spawn(move || {
            let started = Instant::now();

            while started.elapsed() < Duration::from_secs(300) {
                match listener.accept() {
                    Ok((mut stream, _)) => {
                        handle_spotify_callback(&mut stream);
                        return;
                    }
                    Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                        thread::sleep(Duration::from_millis(150));
                    }
                    Err(error) => {
                        set_spotify_status(&format!("Callback error: {error}"));
                        return;
                    }
                }
            }

            set_spotify_status("Spotify login timed out");
        })
        .map_err(|e| format!("Could not start callback thread: {e}"))?;

    let mut auth_url =
        Url::parse("https://accounts.spotify.com/authorize").map_err(|e| e.to_string())?;

    auth_url
        .query_pairs_mut()
        .append_pair("client_id", SPOTIFY_CLIENT_ID)
        .append_pair("response_type", "code")
        .append_pair("redirect_uri", SPOTIFY_REDIRECT_URI)
        .append_pair("scope", SPOTIFY_SCOPES)
        .append_pair("code_challenge_method", "S256")
        .append_pair("code_challenge", &challenge)
        .append_pair("state", &state);

    Ok(auth_url.to_string())
}

fn handle_spotify_callback(stream: &mut TcpStream) {
    let mut buffer = [0u8; 8192];

    let size = match stream.read(&mut buffer) {
        Ok(size) => size,
        Err(error) => {
            set_spotify_status(&format!("Callback read error: {error}"));
            return;
        }
    };

    let request = String::from_utf8_lossy(&buffer[..size]);
    let first_line = request.lines().next().unwrap_or("");
    let path = first_line.split_whitespace().nth(1).unwrap_or("/");

    let callback_url = match Url::parse(&format!("http://127.0.0.1:43821{path}")) {
        Ok(url) => url,
        Err(_) => {
            set_spotify_status("Invalid Spotify callback");
            return;
        }
    };

    let params: std::collections::HashMap<String, String> =
        callback_url.query_pairs().into_owned().collect();

    if let Some(error) = params.get("error") {
        set_spotify_status(&format!("Spotify login failed: {error}"));
        write_callback_page(stream, false);
        return;
    }

    let code = match params.get("code") {
        Some(code) => code.clone(),
        None => {
            set_spotify_status("Spotify did not return an authorization code");
            write_callback_page(stream, false);
            return;
        }
    };

    let returned_state = params.get("state").cloned().unwrap_or_default();

    let verifier = {
        let mut pending = match spotify_pending().lock() {
            Ok(value) => value,
            Err(_) => {
                set_spotify_status("Spotify authentication state error");
                write_callback_page(stream, false);
                return;
            }
        };

        match pending.take() {
            Some((verifier, expected_state)) if expected_state == returned_state => verifier,
            _ => {
                set_spotify_status("Spotify state verification failed");
                write_callback_page(stream, false);
                return;
            }
        }
    };

    match exchange_spotify_code(&code, &verifier) {
        Ok(tokens) => {
            if let Ok(mut stored) = spotify_tokens().lock() {
                *stored = Some(tokens);
            }
            set_spotify_status("Connected to Spotify");
            write_callback_page(stream, true);
        }
        Err(error) => {
            set_spotify_status(&format!("Token exchange failed: {error}"));
            write_callback_page(stream, false);
        }
    }
}

fn write_callback_page(stream: &mut TcpStream, success: bool) {
    let message = if success {
        "Lumora is now connected to Spotify. You can close this tab."
    } else {
        "Spotify connection was not completed. Return to Lumora and try again."
    };

    let html = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nConnection: close\r\n\r\n<!doctype html><html><body style=\"font-family:Arial;background:#111;color:#fff;padding:50px\"><h2>{message}</h2></body></html>"
    );

    let _ = stream.write_all(html.as_bytes());
}

fn exchange_spotify_code(code: &str, verifier: &str) -> Result<SpotifyTokens, String> {
    let response = Client::new()
        .post("https://accounts.spotify.com/api/token")
        .form(&[
            ("client_id", SPOTIFY_CLIENT_ID),
            ("grant_type", "authorization_code"),
            ("code", code),
            ("redirect_uri", SPOTIFY_REDIRECT_URI),
            ("code_verifier", verifier),
        ])
        .send()
        .map_err(|e| e.to_string())?;

    if !response.status().is_success() {
        return Err(response.text().unwrap_or_default());
    }

    let data: Value = response.json().map_err(|e| e.to_string())?;

    let access_token = data["access_token"]
        .as_str()
        .ok_or("Spotify did not return an access token")?
        .to_string();

    let refresh_token = data["refresh_token"].as_str().map(str::to_string);
    let expires_in = data["expires_in"].as_u64().unwrap_or(3600);

    Ok(SpotifyTokens {
        access_token,
        refresh_token,
        expires_at: Instant::now() + Duration::from_secs(expires_in),
    })
}

fn get_valid_spotify_token() -> Result<String, String> {
    let (access_token, refresh_token, needs_refresh) = {
        let stored = spotify_tokens()
            .lock()
            .map_err(|_| "Spotify token storage is unavailable")?;

        let token = stored.as_ref().ok_or("Connect Spotify first")?;

        (
            token.access_token.clone(),
            token.refresh_token.clone(),
            token.expires_at <= Instant::now() + Duration::from_secs(60),
        )
    };

    if !needs_refresh {
        return Ok(access_token);
    }

    let refresh_token = refresh_token.ok_or("Spotify session expired. Please connect again.")?;

    let response = Client::new()
        .post("https://accounts.spotify.com/api/token")
        .form(&[
            ("client_id", SPOTIFY_CLIENT_ID),
            ("grant_type", "refresh_token"),
            ("refresh_token", refresh_token.as_str()),
        ])
        .send()
        .map_err(|e| e.to_string())?;

    if !response.status().is_success() {
        return Err("Spotify token refresh failed. Please reconnect.".to_string());
    }

    let data: Value = response.json().map_err(|e| e.to_string())?;

    let new_access_token = data["access_token"]
        .as_str()
        .ok_or("Spotify did not return a refreshed access token")?
        .to_string();

    let new_refresh_token = data["refresh_token"].as_str().map(str::to_string);
    let expires_in = data["expires_in"].as_u64().unwrap_or(3600);

    let mut stored = spotify_tokens()
        .lock()
        .map_err(|_| "Spotify token storage is unavailable")?;

    *stored = Some(SpotifyTokens {
        access_token: new_access_token.clone(),
        refresh_token: new_refresh_token.or(Some(refresh_token)),
        expires_at: Instant::now() + Duration::from_secs(expires_in),
    });

    Ok(new_access_token)
}

#[tauri::command]
fn spotify_auth_status() -> String {
    spotify_status()
        .lock()
        .map(|status| status.clone())
        .unwrap_or_else(|_| "Status unavailable".to_string())
}

#[tauri::command]
fn spotify_disconnect() -> Result<(), String> {
    let mut stored = spotify_tokens()
        .lock()
        .map_err(|_| "Spotify token storage is unavailable")?;

    *stored = None;
    set_spotify_status("Disconnected");
    Ok(())
}

#[tauri::command]
fn get_spotify_playback() -> Result<Option<SpotifyTrack>, String> {
    let token = get_valid_spotify_token()?;

    let response = Client::new()
        .get("https://api.spotify.com/v1/me/player")
        .bearer_auth(token)
        .send()
        .map_err(|e| e.to_string())?;

    if response.status().as_u16() == 204 {
        return Ok(None);
    }

    if !response.status().is_success() {
        return Err(format!(
            "Spotify API returned {}: {}",
            response.status(),
            response.text().unwrap_or_default()
        ));
    }

    let data: Value = response.json().map_err(|e| e.to_string())?;
    let item = &data["item"];

    if item.is_null() {
        return Ok(None);
    }

    let artists = item["artists"]
        .as_array()
        .map(|items| {
            items
                .iter()
                .filter_map(|artist| artist["name"].as_str())
                .collect::<Vec<_>>()
                .join(", ")
        })
        .unwrap_or_else(|| "Unknown artist".to_string());

    let album_image = item["album"]["images"]
        .as_array()
        .and_then(|images| images.first())
        .and_then(|image| image["url"].as_str())
        .map(str::to_string);

    let spotify_url = item["external_urls"]["spotify"]
        .as_str()
        .map(str::to_string);

    Ok(Some(SpotifyTrack {
        id: item["id"].as_str().map(str::to_string),
        is_playing: data["is_playing"].as_bool().unwrap_or(false),
        title: item["name"].as_str().unwrap_or("Unknown track").to_string(),
        artists,
        album: item["album"]["name"]
            .as_str()
            .unwrap_or("Unknown album")
            .to_string(),
        album_image,
        progress_ms: data["progress_ms"].as_u64(),
        duration_ms: item["duration_ms"].as_u64(),
        spotify_url,
        volume_percent: data["device"]["volume_percent"]
            .as_u64()
            .map(|value| value.min(100) as u8),
    }))
}

#[tauri::command]
fn spotify_is_track_saved(track_id: String) -> Result<bool, String> {
    let token = get_valid_spotify_token()?;
    let uri = format!("spotify:track:{track_id}");
    let response = Client::new()
        .get("https://api.spotify.com/v1/me/library/contains")
        .query(&[("uris", uri)])
        .bearer_auth(token)
        .send()
        .map_err(|error| error.to_string())?;
    if !response.status().is_success() {
        return Err(format!(
            "Spotify library check failed ({}).",
            response.status()
        ));
    }
    let data: Vec<bool> = response.json().map_err(|error| error.to_string())?;
    Ok(data.first().copied().unwrap_or(false))
}

#[tauri::command]
fn spotify_toggle_saved_track(track_id: String) -> Result<bool, String> {
    let was_saved = spotify_is_track_saved(track_id.clone())?;
    let token = get_valid_spotify_token()?;
    let uri = format!("spotify:track:{track_id}");
    let request = if was_saved {
        Client::new().delete("https://api.spotify.com/v1/me/library")
    } else {
        Client::new().put("https://api.spotify.com/v1/me/library")
    };
    let response = request
        .query(&[("uris", uri)])
        .bearer_auth(token)
        .body(String::new())
        .send()
        .map_err(|error| error.to_string())?;
    if response.status().is_success() {
        Ok(!was_saved)
    } else {
        Err(format!(
            "Could not update Spotify liked songs ({}).",
            response.status()
        ))
    }
}

#[tauri::command]
fn spotify_playback_action(action: String) -> Result<(), String> {
    let endpoint = match action.as_str() {
        "play" => "play",
        "pause" => "pause",
        "next" => "next",
        "previous" => "previous",
        _ => return Err("Unsupported playback action".to_string()),
    };
    let token = get_valid_spotify_token()?;
    let response = Client::new()
        .request(
            match action.as_str() {
                "play" => reqwest::Method::PUT,
                "pause" => reqwest::Method::PUT,
                _ => reqwest::Method::POST,
            },
            format!("https://api.spotify.com/v1/me/player/{endpoint}"),
        )
        .bearer_auth(token)
        // Spotify's player endpoints reject an unknown-length empty request from reqwest.
        .body(String::new())
        .send()
        .map_err(|error| error.to_string())?;
    if response.status().is_success() || response.status().as_u16() == 204 {
        Ok(())
    } else {
        Err(format!(
            "Spotify playback control failed ({}). Make sure Spotify is open on an active device.",
            response.status()
        ))
    }
}

#[tauri::command]
fn spotify_seek(position_ms: u64) -> Result<(), String> {
    let token = get_valid_spotify_token()?;
    let response = Client::new()
        .put("https://api.spotify.com/v1/me/player/seek")
        .query(&[("position_ms", position_ms)])
        .bearer_auth(token)
        // Send a known-length body so Spotify does not reject the request with 411.
        .body(String::new())
        .send()
        .map_err(|error| error.to_string())?;

    if response.status().is_success() || response.status().as_u16() == 204 {
        Ok(())
    } else {
        let status = response.status();
        let details = response.text().unwrap_or_default();
        Err(format!("Spotify seek failed ({status}): {details}"))
    }
}

#[tauri::command]
fn spotify_set_volume(volume: u8) -> Result<(), String> {
    let token = get_valid_spotify_token()?;
    let response = Client::new()
        .put("https://api.spotify.com/v1/me/player/volume")
        .query(&[("volume_percent", volume.min(100))])
        .bearer_auth(token)
        .body(String::new())
        .send()
        .map_err(|error| error.to_string())?;
    if response.status().is_success() || response.status().as_u16() == 204 {
        Ok(())
    } else {
        Err(format!(
            "Spotify volume control failed ({}).",
            response.status()
        ))
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .invoke_handler(tauri::generate_handler![
            get_audio_level,
            get_audio_bands,
            start_audio_capture,
            begin_spotify_auth,
            spotify_auth_status,
            spotify_disconnect,
            get_spotify_playback,
            spotify_playback_action,
            spotify_seek,
            spotify_set_volume,
            spotify_is_track_saved,
            spotify_toggle_saved_track,
            meko::meko_test_connection,
            meko::meko_start_session,
            meko::meko_record_session,
            meko::meko_save_learning
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
