
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import "./Spotify.css";

type SpotifyTrack = {
  id: string | null;
  is_playing: boolean;
  title: string;
  artists: string;
  album: string;
  album_image: string | null;
  progress_ms: number | null;
  duration_ms: number | null;
  spotify_url: string | null;
  volume_percent: number | null;
};

type LyricLine = {
  time: number;
  text: string;
};

type LyricsResult = {
  syncedLyrics: string | null;
  plainLyrics: string | null;
};

type CatMood = "idle" | "blink" | "loaf" | "groom" | "stretch" | "play" | "walk" | "sleep";

function PixelCat({ lightingColour }: { lightingColour: string }) {
  const [mood, setMood] = useState<CatMood>("idle");
  const [variant, setVariant] = useState<"black" | "orange">("black");
  const [right, setRight] = useState(18);
  const [departing, setDeparting] = useState(false);
  const clickCount = useRef(0);

  useEffect(() => {
    let timer = 0;
    const schedule = () => {
      timer = window.setTimeout(() => {
        const moods: CatMood[] = ["idle", "blink", "loaf", "groom", "stretch", "play", "walk", "sleep"];
        const nextMood = moods[Math.floor(Math.random() * moods.length)];
        if (nextMood === "walk") setRight((value) => Math.max(18, Math.min(190, value + (Math.random() > .5 ? 75 : -75))));
        setMood(nextMood);
        timer = window.setTimeout(() => {
          setMood("idle");
          timer = window.setTimeout(schedule, 1000 + Math.random() * 4000);
        }, nextMood === "blink" ? 260 : nextMood === "sleep" ? 6500 : nextMood === "walk" ? 7000 : 3000 + Math.random() * 5000);
      }, 7000 + Math.random() * 11000);
    };
    schedule();
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    let enterTimer = 0;
    let swapTimer = 0;
    const swap = () => {
      setMood("walk");
      setDeparting(true);
      enterTimer = window.setTimeout(() => {
        setVariant((value) => value === "black" ? "orange" : "black");
        setRight(-110);
        setDeparting(false);
        requestAnimationFrame(() => setRight(18));
        setMood("walk");
        swapTimer = window.setTimeout(swap, 60000 + Math.random() * 240000);
      }, 6500);
    };
    swapTimer = window.setTimeout(swap, 60000 + Math.random() * 240000);
    return () => { window.clearTimeout(enterTimer); window.clearTimeout(swapTimer); };
  }, []);

  const playAgain = () => {
    if (variant === "black") {
      clickCount.current += 1;
      if (clickCount.current >= 5) {
        clickCount.current = 0;
        setMood("walk");
        setDeparting(true);
        window.setTimeout(() => {
          setVariant("orange");
          setRight(-110);
          setDeparting(false);
          requestAnimationFrame(() => setRight(18));
          setMood("walk");
        }, 6500);
        return;
      }
    }
    const moods: CatMood[] = ["blink", "loaf", "groom", "stretch", "play", "walk", "sleep"];
    setMood(moods[Math.floor(Math.random() * moods.length)]);
  };

  return createPortal((
    <button className={`pixel-cat cat-${variant} mood-${mood} ${departing ? "departing" : ""}`} style={{ right, left: "auto", transitionDuration: mood === "walk" || departing ? "6s" : ".8s", "--cat-color": lightingColour } as React.CSSProperties} onClick={playAgain} title="A little cat. Click to see what it does." aria-label={`${variant} pixel cat companion`}>
      <span className="cat-speech" aria-hidden="true">{mood === "sleep" ? "z z" : mood === "play" ? "*" : ""}</span>
      <svg viewBox="0 0 64 56" role="img" aria-hidden="true" shapeRendering="crispEdges">
        <g className="cat-tail">
          <rect x="47" y="30" width="5" height="5" /><rect x="52" y="25" width="5" height="5" /><rect x="52" y="20" width="5" height="5" /><rect x="47" y="16" width="5" height="5" />
        </g>
        <g className="cat-legs"><rect className="leg leg-back" x="18" y="36" width="7" height="12" /><rect className="leg leg-front" x="39" y="36" width="7" height="12" /></g>
        <g className="cat-body"><rect x="18" y="31" width="28" height="13" rx="3" /><rect x="13" y="35" width="8" height="8" /><rect x="40" y="35" width="8" height="8" /></g>
        <g className="cat-head">
          <rect x="18" y="11" width="28" height="24" rx="3" /><rect x="16" y="17" width="32" height="13" />
          <path d="M18 19V5h5v5h5v5h-5v4zm23-4h-5v-5h5V5h5v14h-5z" />
          <path className="cat-ear-inner" d="M20 10h3v5h-3zm19 0h3v5h-3z" />
          <g className="cat-eyes"><rect x="23" y="21" width="4" height="5" /><rect x="37" y="21" width="4" height="5" /></g>
          <g className="cat-closed-eyes"><rect x="22" y="23" width="6" height="2" /><rect x="36" y="23" width="6" height="2" /></g>
          <rect className="cat-nose" x="31" y="27" width="3" height="2" />
          <g className="cat-whiskers"><rect x="10" y="25" width="8" height="1" /><rect x="11" y="29" width="7" height="1" /><rect x="46" y="25" width="8" height="1" /><rect x="46" y="29" width="7" height="1" /></g>
        </g>
        <g className="cat-toy"><rect x="7" y="43" width="5" height="5" /><rect x="5" y="45" width="9" height="2" /></g>
      </svg>
      <span className="cat-shadow" aria-hidden="true" />
    </button>
  ), document.body);
}

function parseLyrics(value: string): LyricLine[] {
  const lines: LyricLine[] = [];
  const timestampRegex = /\[(\d{2}):(\d{2})(?:\.(\d{1,3}))?\]/g;

  for (const rawLine of value.split(/\r?\n/)) {
    const matches = [...rawLine.matchAll(timestampRegex)];
    const text = rawLine.replace(timestampRegex, "").trim();

    if (!text) continue;

    for (const match of matches) {
      const minutes = Number(match[1]);
      const seconds = Number(match[2]);
      const fraction = Number(`0.${match[3] || "0"}`);

      lines.push({
        time: minutes * 60 + seconds + fraction,
        text,
      });
    }
  }

  return lines.sort((a, b) => a.time - b.time);
}

function formatTime(milliseconds: number) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
}

export default function SpotifyPage({ onToggleOverlay, overlayActive, onOpenStudio }: {
  onToggleOverlay: (settings: { colour: string; lyricColour: string; intensity: number; effect: string }) => void;
  overlayActive: boolean;
  onOpenStudio: () => void;
}) {
  const [status, setStatus] = useState("Disconnected");
  const [track, setTrack] = useState<SpotifyTrack | null>(null);
  const [error, setError] = useState("");
  const [connecting, setConnecting] = useState(false);

  const [lyrics, setLyrics] = useState<LyricsResult | null>(null);
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const [lyricsError, setLyricsError] = useState("");

  const [progress, setProgress] = useState(0);
  const [isSeeking, setIsSeeking] = useState(false);
  const [volume, setVolume] = useState(50);
  const volumeTimer = useRef<number | undefined>(undefined);
  const seekTimer = useRef<number | undefined>(undefined);
  const seekQueueRef = useRef<Promise<void>>(Promise.resolve());
  const isSeekingRef = useRef(false);
  const pointerSeekingRef = useRef(false);
  const seekPositionRef = useRef(0);
  const seekVersionRef = useRef(0);
  const queuedSeekVersionRef = useRef(-1);
  const [isLiked, setIsLiked] = useState(false);
  const [likeError, setLikeError] = useState("");

  const [lightingEnabled, setLightingEnabled] = useState(true);
  const [lightingColour, setLightingColour] = useState("#a98aff");
  const [intensity, setIntensity] = useState(65);
  const [lightingSource, setLightingSource] = useState<"match" | "custom">("match");
  const [lyricColour, setLyricColour] = useState("#ffffff");
  const [effect, setEffect] = useState("Aurora");

  const connected = status === "Connected to Spotify";
  const palette = { name: lightingSource === "match" ? "Album match" : "Custom", colour: lightingColour, glow: `${parseInt(lightingColour.slice(1, 3), 16)}, ${parseInt(lightingColour.slice(3, 5), 16)}, ${parseInt(lightingColour.slice(5, 7), 16)}` };

  useEffect(() => {
    if (lightingSource !== "match" || !track?.album_image) return;
    let cancelled = false;
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 32;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) return;
        context.drawImage(image, 0, 0, 32, 32);
        const pixels = context.getImageData(0, 0, 32, 32).data;
        let best = { score: -1, r: 169, g: 138, b: 255 };
        for (let i = 0; i < pixels.length; i += 16) {
          const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
          const max = Math.max(r, g, b), min = Math.min(r, g, b);
          const saturation = max ? (max - min) / max : 0;
          const brightness = (r + g + b) / 3;
          const score = saturation * 1.4 - Math.abs(brightness - 150) / 255;
          if (score > best.score) best = { score, r, g, b };
        }
        if (!cancelled) setLightingColour(`#${[best.r, best.g, best.b].map((channel) => Math.round(channel).toString(16).padStart(2, "0")).join("")}`);
      } catch { /* Some image hosts block canvas sampling; retain the last accent. */ }
    };
    image.src = track.album_image;
    return () => { cancelled = true; };
  }, [lightingSource, track?.album_image]);

  const fetchPlayback = useCallback(async () => {
    try {
      const currentStatus = await invoke<string>("spotify_auth_status");
      setStatus(currentStatus);

      if (currentStatus === "Connected to Spotify") {
        const currentTrack = await invoke<SpotifyTrack | null>(
          "get_spotify_playback"
        );

        setTrack(currentTrack);

        if (currentTrack) {
          if (!isSeekingRef.current) setProgress(currentTrack.progress_ms ?? 0);
          setVolume(currentTrack.volume_percent ?? 50);
        }
        setError("");
      } else {
        setTrack(null);
        setProgress(0);
      }
    } catch (err) {
      setError(String(err));
    }
  }, []);

  useEffect(() => {
    void fetchPlayback();

    const timer = window.setInterval(() => {
      void fetchPlayback();
    }, 3000);

    return () => window.clearInterval(timer);
  }, [fetchPlayback]);

  useEffect(() => {
    let cancelled = false;
    setIsLiked(false);
    if (!connected || !track?.id) return;
    invoke<boolean>("spotify_is_track_saved", { trackId: track.id })
      .then((saved) => { if (!cancelled) setIsLiked(saved); })
      .catch((err) => { if (!cancelled) setLikeError(String(err)); });
    return () => { cancelled = true; };
  }, [connected, track?.id]);

  useEffect(() => {
    if (!track?.is_playing) return;

    const timer = window.setInterval(() => {
      setProgress((current) => {
        if (isSeekingRef.current) return current;
        const duration = track.duration_ms ?? current;
        return Math.min(duration, current + 250);
      });
    }, 250);

    return () => window.clearInterval(timer);
  }, [track?.is_playing, track?.title, track?.artists, track?.duration_ms]);

  useEffect(() => () => window.clearTimeout(seekTimer.current), []);

  const trackKey = track
    ? `${track.title}-${track.artists}-${track.album}`
    : "";

  useEffect(() => {
    let cancelled = false;

    async function loadLyrics() {
      if (!track) {
        setLyrics(null);
        setLyricsError("");
        return;
      }

      setLyrics(null);
      setLyricsError("");
      setLyricsLoading(true);

      try {
        const url = new URL("https://lrclib.net/api/get");
        url.searchParams.set("track_name", track.title);
        url.searchParams.set("artist_name", track.artists);

        if (track.album) {
          url.searchParams.set("album_name", track.album);
        }

        if (track.duration_ms) {
          url.searchParams.set(
            "duration",
            String(Math.round(track.duration_ms / 1000))
          );
        }

        let response = await fetch(url.toString(), {
          headers: { "Lrclib-Client": "Lumora/0.1.0" },
        });

        if (!response.ok) {
          const searchUrl = new URL("https://lrclib.net/api/search");
          searchUrl.searchParams.set(
            "q",
            `${track.title} ${track.artists}`
          );

          response = await fetch(searchUrl.toString(), {
            headers: { "Lrclib-Client": "Lumora/0.1.0" },
          });

          if (response.ok) {
            const results = await response.json();
            const first = Array.isArray(results) ? results[0] : null;

            if (first) {
              if (!cancelled) {
                setLyrics({
                  syncedLyrics: first.syncedLyrics ?? null,
                  plainLyrics: first.plainLyrics ?? null,
                });
              }
              return;
            }
          }
        } else {
          const result = await response.json();

          if (!cancelled) {
            setLyrics({
              syncedLyrics: result.syncedLyrics ?? null,
              plainLyrics: result.plainLyrics ?? null,
            });
          }
          return;
        }

        if (!cancelled) {
          setLyricsError("No lyrics found for this track.");
        }
      } catch {
        if (!cancelled) {
          setLyricsError("Could not load lyrics. Check your internet connection.");
        }
      } finally {
        if (!cancelled) setLyricsLoading(false);
      }
    }

    void loadLyrics();

    return () => {
      cancelled = true;
    };
  }, [trackKey]);

  const lyricLines = useMemo(() => {
    if (lyrics?.syncedLyrics) {
      return parseLyrics(lyrics.syncedLyrics);
    }

    return (lyrics?.plainLyrics ?? "")
      .split(/\r?\n/)
      .map((text) => ({ time: 0, text: text.trim() }))
      .filter((line) => line.text);
  }, [lyrics]);

  const activeLyricIndex = useMemo(() => {
    if (!lyrics?.syncedLyrics || !lyricLines.length) return 0;

    const seconds = progress / 1000;
    let active = 0;

    for (let i = 0; i < lyricLines.length; i++) {
      if (lyricLines[i].time <= seconds) active = i;
      else break;
    }

    return active;
  }, [lyrics?.syncedLyrics, lyricLines, progress]);

  const previousLyric = lyricLines[activeLyricIndex - 1];
  const currentLyric = lyricLines[activeLyricIndex];
  const nextLyric = lyricLines[activeLyricIndex + 1];

  const duration = track?.duration_ms ?? 0;
  const progressPercent = duration
    ? Math.min(100, (progress / duration) * 100)
    : 0;

  const connectSpotify = async () => {
    setConnecting(true);
    setError("");

    try {
      const authorizationUrl = await invoke<string>("begin_spotify_auth");
      await openUrl(authorizationUrl);
      setStatus("Waiting for Spotify login");
    } catch (err) {
      setError(String(err));
    } finally {
      setConnecting(false);
    }
  };

  const disconnectSpotify = async () => {
    try {
      await invoke("spotify_disconnect");
      setTrack(null);
      setLyrics(null);
      setStatus("Disconnected");
      setError("");
    } catch (err) {
      setError(String(err));
    }
  };

  const openSpotify = async () => {
    if (track?.spotify_url) {
      await openUrl(track.spotify_url);
    }
  };

  const controlPlayback = async (action: "previous" | "pause" | "play" | "next") => {
    try {
      await invoke("spotify_playback_action", { action });
      setError("");
      window.setTimeout(() => void fetchPlayback(), 500);
    } catch (err) {
      setError(String(err));
    }
  };

  const commitSeek = useCallback(() => {
    window.clearTimeout(seekTimer.current);
    if (!isSeekingRef.current) return;

    const version = seekVersionRef.current;
    if (queuedSeekVersionRef.current === version) return;
    queuedSeekVersionRef.current = version;
    const positionMs = seekPositionRef.current;

    seekQueueRef.current = seekQueueRef.current.then(async () => {
      // Skip stale queued positions so a quick back-and-forth drag ends at the latest one.
      if (version !== seekVersionRef.current) return;
      try {
        await invoke("spotify_seek", { positionMs });
        if (version !== seekVersionRef.current) return;
        await new Promise<void>((resolve) => window.setTimeout(resolve, 300));
        if (version !== seekVersionRef.current) return;

        isSeekingRef.current = false;
        setIsSeeking(false);
        setError("");
        await fetchPlayback();
      } catch (err) {
        if (version !== seekVersionRef.current) return;
        isSeekingRef.current = false;
        setIsSeeking(false);
        setError(String(err));
        void fetchPlayback();
      }
    });
  }, [fetchPlayback]);

  const updateSeek = (positionMs: number) => {
    const durationMs = track?.duration_ms ?? 0;
    const target = Math.max(0, Math.min(durationMs, positionMs));
    seekPositionRef.current = target;
    seekVersionRef.current += 1;
    isSeekingRef.current = true;
    setIsSeeking(true);
    setProgress(target);

    if (!pointerSeekingRef.current) {
      window.clearTimeout(seekTimer.current);
      seekTimer.current = window.setTimeout(commitSeek, 500);
    }
  };

  const finishPointerSeek = () => {
    pointerSeekingRef.current = false;
    commitSeek();
  };

  const setSpotifyVolume = (value: number) => {
    setVolume(value);
    window.clearTimeout(volumeTimer.current);
    volumeTimer.current = window.setTimeout(() => {
      invoke("spotify_set_volume", { volume: value }).catch((err) => setError(String(err)));
    }, 250);
  };

  const toggleLike = async () => {
    if (!track?.id) return;
    try {
      const saved = await invoke<boolean>("spotify_toggle_saved_track", { trackId: track.id });
      setIsLiked(saved);
      setLikeError("");
    } catch (err) {
      setLikeError(String(err));
    }
  };
  const stageStyle = {
    "--ambient-colour": palette.colour,
    "--ambient-glow": palette.glow,
    "--album-accent": palette.colour,
    "--ambient-intensity": lightingEnabled ? intensity / 100 : 0,
  } as React.CSSProperties;

  if (!connected) {
    return (
      <div className="spotify-page spotify-connect-page">
        <PixelCat lightingColour={lightingColour} />
        <header className="companion-header">
          <div className="companion-brand">
            <span className="brand-symbol">◈</span>
            <strong>lumora</strong>
            <span className="brand-divider">/</span>
            <span className="brand-subtitle">SPOTIFY COMPANION</span>
          </div>
          <span className="connection-status">
            <i className="status-dot disconnected" />
            {status}
          </span>
          <button className="session-studio-link" onClick={onOpenStudio}>Session Studio <span>↗</span></button>
        </header>

        <main className="connect-content">
          <div className="connect-orb">♫</div>
          <span className="companion-eyebrow">YOUR MUSIC, YOUR SPACE</span>
          <h1>Make your music <span>feel different.</span></h1>
          <p>
            Connect Spotify to bring your current track, lyrics and ambient
            atmosphere together in one place.
          </p>

          <button
            className="spotify-connect-button"
            onClick={connectSpotify}
            disabled={connecting || status === "Waiting for Spotify login"}
          >
            {connecting
              ? "Opening Spotify..."
              : status === "Waiting for Spotify login"
                ? "Waiting for authorization..."
                : "Connect Spotify"}
            <span>↗</span>
          </button>

          {error && <p className="companion-error">{error}</p>}

          <span className="connect-footnote">
            After authorizing Lumora in your browser, return to this window.
          </span>
        </main>
      </div>
    );
  }

  return (
    <div
      className="spotify-page companion-page"
      style={stageStyle}
    >
      {!overlayActive && <PixelCat lightingColour={lightingColour} />}
      <header className="companion-header">
        <div className="companion-brand">
          <span className="brand-symbol">◈</span>
          <strong>lumora</strong>
          <span className="brand-divider">/</span>
          <span className="brand-subtitle">SPOTIFY COMPANION</span>
        </div>

        <nav className="companion-nav">
          <span className="nav-active">Now playing</span>
        </nav>

        <div className="header-right">
          <span className="connection-status">
            <i className="status-dot connected" />
            Spotify connected
          </span>
          <button className="session-studio-link" onClick={onOpenStudio}>Session Studio <span>↗</span></button>
          <button
            className="header-disconnect"
            onClick={disconnectSpotify}
            title="Disconnect Spotify"
          >
            Disconnect
          </button>
        </div>
      </header>

      <main className="companion-layout">
        <aside className="companion-sidebar">
          <section className="current-sound-section">
            <div className="section-kicker">YOUR CURRENT SOUND</div>

            {track ? (
              <>
                <div className="companion-album-wrap">
                  {track.album_image ? (
                    <img
                      className="companion-album-art"
                      src={track.album_image}
                      alt={`${track.album} album artwork`}
                    />
                  ) : (
                    <div className="companion-album-placeholder">♫</div>
                  )}
                  <div className="album-art-glow" />
                </div>

                <div className="companion-track-heading">
                  <div className="track-heading-text">
                    <h1>{track.title}</h1>
                    <p>{track.artists}</p>
                  </div>
                  <button className={`track-like ${isLiked ? "liked" : ""}`} onClick={() => void toggleLike()} disabled={!track.id} aria-label={isLiked ? "Remove from liked songs" : "Add to liked songs"} title={isLiked ? "Remove from liked songs" : "Like song"}>{isLiked ? "♥" : "♡"}</button>
                </div>

                <div className="companion-album-name">{track.album}</div>

                <div className="track-progress">
                  <div className={`progress-track ${isSeeking ? "is-seeking" : ""}`}>
                    <div
                      className="progress-fill"
                      style={{ width: `${progressPercent}%` }}
                    />
                    <input
                      className="progress-seek"
                      type="range"
                      min="0"
                      max={Math.max(duration, 1)}
                      step="250"
                      value={Math.min(Math.max(progress, 0), duration || 0)}
                      onChange={(event) => updateSeek(Number(event.currentTarget.value))}
                      onPointerDown={() => { pointerSeekingRef.current = true; }}
                      onPointerUp={finishPointerSeek}
                      onPointerCancel={finishPointerSeek}
                      onKeyUp={commitSeek}
                      onBlur={commitSeek}
                      disabled={!track || duration <= 0}
                      aria-label="Seek through the current Spotify track"
                      aria-valuetext={`${formatTime(progress)} of ${formatTime(duration)}`}
                    />
                  </div>
                  <div className="progress-times">
                    <span>{formatTime(progress)}</span>
                    <span>{formatTime(duration)}</span>
                  </div>
                </div>
                <div className="transport-controls" aria-label="Spotify playback controls">
                  <button className="previous-control" onClick={() => void controlPlayback("previous")} aria-label="Previous track" title="Previous track" />
                  <button className={track.is_playing ? "stop-control" : "play-control"} onClick={() => void controlPlayback(track.is_playing ? "pause" : "play")} aria-label={track.is_playing ? "Pause playback" : "Resume playback"} title={track.is_playing ? "Pause playback" : "Resume playback"} />
                  <button className="next-control" onClick={() => void controlPlayback("next")} aria-label="Next track" title="Next track" />
                </div>
                <label className="volume-slider-row"><span className="volume-label">Volume</span><input type="range" min="0" max="100" value={volume} onChange={(event) => setSpotifyVolume(Number(event.target.value))} aria-label="Spotify volume"/><span>{volume}%</span></label>
                {likeError && <p className="companion-error">{likeError}</p>}
                {track.spotify_url && (
                  <button className="open-spotify-button" onClick={openSpotify}>
                    Open in Spotify <span>↗</span>
                  </button>
                )}
              </>
            ) : (
              <div className="no-track-card">
                <div className="no-track-icon">♫</div>
                <strong>Nothing playing yet</strong>
                <p>Start playing a track on Spotify and it will appear here.</p>
              </div>
            )}
          </section>

          <section className="ambient-panel">
            <div className="ambient-panel-heading">
              <div>
                <div className="ambient-kicker"><span>▥</span> YOUR ATMOSPHERE</div>
                <h2>Ambient Lighting</h2>
                <p>Sync your space with immersive light effects</p>
              </div>
              <button
                className={`ambient-toggle ${lightingEnabled ? "enabled" : ""}`}
                onClick={() => setLightingEnabled((value) => !value)}
                aria-label="Toggle ambient atmosphere"
                aria-pressed={lightingEnabled}
              >
                <span />
              </button>
            </div>

            <div className="ambient-source">
              <button
                className={lightingSource === "match" ? "selected" : ""}
                onClick={() => setLightingSource("match")}
              >
                Match album
              </button>
              <button
                className={lightingSource === "custom" ? "selected" : ""}
                onClick={() => setLightingSource("custom")}
              >
                Custom
              </button>
            </div>

            <label className="atmosphere-setting color-setting"><span className="setting-icon">✎</span><span className="setting-copy"><strong>Lighting colour</strong><small>Set the base ambient colour</small></span><input type="color" value={lightingColour} onChange={(event) => { setLightingColour(event.target.value); setLightingSource("custom"); }} aria-label="Lighting colour" /><span className="setting-chevron">›</span></label>

            <div className="atmosphere-setting intensity-setting"><span className="setting-icon sun-icon">☼</span><span className="setting-copy"><strong>Intensity</strong><small>Adjust the brightness of the lights</small></span><span className="intensity-value">{intensity}%</span><input id="ambient-intensity" type="range" min="0" max="100" value={intensity} onChange={(event) => setIntensity(Number(event.target.value))} aria-label="Lighting intensity" /></div>

            <div className="atmosphere-setting modes-setting"><span className="setting-icon">▱</span><span className="setting-copy"><strong>Lighting mode</strong><small>Choose a dynamic lighting effect</small></span><div className="lighting-modes">{["Aurora", "Pulse", "Waves", "Comet", "Ribbons", "LSD"].map((mode) => <button key={mode} className={effect === mode ? "selected" : ""} onClick={() => setEffect(mode)}>{mode}</button>)}</div></div>

            <label className="atmosphere-setting color-setting lyric-color-setting"><span className="setting-icon text-icon">Tt</span><span className="setting-copy"><strong>Lyrics colour</strong><small>Set the colour for lyrics display</small></span><input type="color" value={lyricColour} onChange={(event) => setLyricColour(event.target.value)} aria-label="Lyrics colour" /><span className="setting-chevron">›</span></label>

            <p className="ambient-note">
              {lightingSource === "match"
                ? "✓  Album atmosphere matched"
                : `${palette.name} atmosphere selected`}
            </p>
          </section>

          <div className="companion-device">
            <span className="device-icon">▣</span>
            <span>Connected to this PC</span>
            <span className="device-dot" />
          </div>
        </aside>

        <section className="lyrics-stage">
          <div className="lyrics-stage-heading">
            <div>
              <div className="section-kicker">THE WORDS BEHIND THE MUSIC</div>
              <div className="lyrics-title-row">
                <h2>Lyrics</h2>
                <span className="live-sync-pill">
                  <i />
                  {lyrics?.syncedLyrics ? "LIVE SYNC" : "LYRICS"}
                </span>
              </div>
            </div>

            <button className="fullscreen-button ambient-launch" onClick={() => onToggleOverlay({ colour: palette.colour, lyricColour, intensity, effect })}>
              {overlayActive ? "Exit ambient · Esc" : "Enter ambient mode"}
            </button>
          </div>

          <div className="lyrics-atmosphere">
            <div className="lyrics-ambient-glow" />

            {lyricsLoading ? (
              <div className="lyrics-empty">
                <div className="lyrics-loading-orb">♫</div>
                <strong>Finding your lyrics</strong>
                <p>Looking up {track?.title ?? "your track"}...</p>
              </div>
            ) : lyricsError ? (
              <div className="lyrics-empty">
                <div className="lyrics-loading-orb">♪</div>
                <strong>Lyrics unavailable</strong>
                <p>{lyricsError}</p>
              </div>
            ) : lyricLines.length ? (
              <div className="lyrics-lines">
                <p className="lyric-previous">
                  {previousLyric?.text ?? ""}
                </p>
                <p className="lyric-current" key={`${trackKey}-${activeLyricIndex}`}>
                  {currentLyric?.text ?? "♪"}
                </p>
                <p className="lyric-next">
                  {nextLyric?.text ?? ""}
                </p>
                {!lyrics?.syncedLyrics && (
                  <span className="unsynced-note">
                    These lyrics are not timestamped
                  </span>
                )}
              </div>
            ) : (
              <div className="lyrics-empty">
                <div className="lyrics-loading-orb">♫</div>
                <strong>Let the music play</strong>
                <p>Lyrics for your current track will appear here.</p>
              </div>
            )}

            <div className="lyrics-stage-footer">
              <span>
                {lyrics?.syncedLyrics ? "SYNCED LYRICS" : "POWERED BY LRCLIB"}
              </span>
              <span>
                {track?.is_playing ? "● FOLLOWING THE MUSIC" : "Ⅱ PLAYBACK PAUSED"}
              </span>
            </div>
          </div>

          <div className="lyrics-bottom-bar">
            <div className="lyrics-track-caption">
              {track ? `${track.title} · ${track.artists}` : "Waiting for Spotify"}
            </div>
            <div className="lyrics-bottom-right">
              <span>{formatTime(progress)} / {formatTime(duration)}</span>
              <span className="lyrics-sync-caption">
                {lyrics?.syncedLyrics ? "Timestamp sync" : "Track lyrics"}
              </span>
            </div>
          </div>

          {error && <p className="companion-error">{error}</p>}
        </section>
      </main>
    </div>
  );
}
