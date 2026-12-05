
import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import "./Overlay.css";

export default function Overlay() {
  const params = new URLSearchParams(window.location.search);

  const colour = params.get("colour") || "#9b65ff";
  const intensity = Math.max(0, Math.min(100, Number(params.get("intensity") || 75)));
  const effect = params.get("effect") || "Aurora";
  const lyricColour = params.get("lyricColour") || colour;

  const [audioLevel, setAudioLevel] = useState(0);
  const [bands, setBands] = useState({ bass: 0, mids: 0, treble: 0 });
  const [track, setTrack] = useState<{ title: string; artists: string; progress_ms: number | null; is_playing: boolean; receivedAt: number } | null>(null);
  const [lyrics, setLyrics] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const lyricLines = useMemo(() => (lyrics || "").split(/\r?\n/).flatMap((line) => {
    const match = line.match(/^\[(\d{2}):(\d{2})(?:\.(\d{1,3}))?\](.*)$/);
    if (!match || !match[4].trim()) return [];
    return [{ time: Number(match[1]) * 60 + Number(match[2]) + Number(`0.${match[3] || "0"}`), text: match[4].trim() }];
  }), [lyrics]);

  const activeLyricIndex = lyricLines.findIndex((line, index) =>
    line.time <= elapsed && (index === lyricLines.length - 1 || lyricLines[index + 1].time > elapsed)
  );
  const activeLyric = activeLyricIndex >= 0 ? lyricLines[activeLyricIndex] : null;

  useEffect(() => {
    getCurrentWindow().setIgnoreCursorEvents(false).catch(console.error);

    let active = true;

    const timer = window.setInterval(() => {
      invoke<number>("get_audio_level")
        .then(level => {
          if (active) setAudioLevel(Math.max(0, Math.min(1, level)));
        })
        .catch(console.error);
      invoke<typeof bands>("get_audio_bands")
        .then(nextBands => {
          if (active) {
            setBands({
              bass: Math.max(0, Math.min(1, nextBands.bass || 0)),
              mids: Math.max(0, Math.min(1, nextBands.mids || 0)),
              treble: Math.max(0, Math.min(1, nextBands.treble || 0)),
            });
          }
        })
        .catch(() => undefined);
    }, 50);

    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    const refresh = () => invoke<Omit<NonNullable<typeof track>, "receivedAt"> | null>("get_spotify_playback")
      .then((current) => setTrack(current ? { ...current, receivedAt: Date.now() } : null))
      .catch(() => setTrack(null));
    void refresh();
    const timer = window.setInterval(() => void refresh(), 2000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!track) { setLyrics(null); return; }
    let cancelled = false;
    const url = new URL("https://lrclib.net/api/get");
    url.searchParams.set("track_name", track.title);
    url.searchParams.set("artist_name", track.artists);
    fetch(url.toString(), { headers: { "Lrclib-Client": "Lumora/0.1.0" } })
      .then((response) => response.ok ? response.json() : null)
      .then((data) => { if (!cancelled) setLyrics(data?.syncedLyrics || null); })
      .catch(() => { if (!cancelled) setLyrics(null); });
    return () => { cancelled = true; };
  }, [track?.title, track?.artists]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setElapsed(((track?.progress_ms || 0) / 1000) + (track?.is_playing && track ? (Date.now() - track.receivedAt) / 1000 : 0));
    }, 200);
    return () => window.clearInterval(timer);
  }, [track]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") void getCurrentWindow().close();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Keep the overlay airy while letting real audio peaks lift the light in time.
  const reactiveLevel = Math.min(1, Math.max(audioLevel, bands.bass * 1.15));
  const glowOpacity = (intensity / 100) * 0.7 * (0.25 + reactiveLevel * 0.75);
  const glowBlur = 7 + audioLevel * 7 + bands.bass * 10;

  return (
    <div
      className={`lumora-overlay effect-${effect.toLowerCase()}`}
      onClick={() => void getCurrentWindow().close()}
      style={{
        "--light-color": colour,
        "--lyric-color": lyricColour,
        "--glow-opacity": glowOpacity,
        "--glow-blur": `${glowBlur}px`,
        "--corner-scale": 0.75 + audioLevel * 0.2 + bands.bass * 0.35,
        "--bass": bands.bass,
        "--mids": bands.mids,
        "--treble": bands.treble,
        "--audio-level": audioLevel,
      } as React.CSSProperties}
    >
      <div className="edge edge-top" />
      <div className="edge edge-bottom" />
      <div className="edge edge-left" />
      <div className="edge edge-right" />
      <div className="corner corner-top-left" />
      <div className="corner corner-top-right" />
      <div className="corner corner-bottom-left" />
      <div className="corner corner-bottom-right" />
      {track && <div className="ambient-track"><strong>{track.title}</strong><span>{track.artists}</span></div>}
      <div className="ambient-lyrics" aria-live="polite">
        {activeLyric && <p key={`${track?.title}-${activeLyric.time}-${activeLyric.text}`} style={{ left: `${22 + ((Math.floor(activeLyric.time / 4) * 29) % 56)}%`, top: `${25 + ((Math.floor(activeLyric.time / 4) * 37) % 46)}%` }}>{activeLyric.text}</p>}
      </div>
    </div>
  );
}
