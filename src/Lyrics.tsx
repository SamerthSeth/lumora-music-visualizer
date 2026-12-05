
import { useEffect, useMemo, useState } from "react";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { getCurrentWindow } from "@tauri-apps/api/window";
import "./Lyrics.css";

type Track = {
  id: number;
  trackName: string;
  artistName: string;
  albumName: string;
  duration: number;
  instrumental: boolean;
  plainLyrics: string | null;
  syncedLyrics: string | null;
  hasWordSync?: boolean;
};

type LyricLine = {
  time: number;
  text: string;
};

type LyricsPayload = {
  track: Track;
  colour: string;
  fontSize: number;
};

function parseLyrics(value: string): LyricLine[] {
  const result: LyricLine[] = [];
  const timestampRegex = /\[(\d{2}):(\d{2})(?:\.(\d{1,3}))?\]/g;

  for (const line of value.split(/\r?\n/)) {
    const matches = [...line.matchAll(timestampRegex)];
    const text = line.replace(timestampRegex, "").trim();

    for (const match of matches) {
      const minutes = Number(match[1]);
      const seconds = Number(match[2]);
      const fraction = Number(`0.${match[3] || "0"}`);

      if (text) {
        result.push({
          time: minutes * 60 + seconds + fraction,
          text,
        });
      }
    }
  }

  return result.sort((a, b) => a.time - b.time);
}

function formatDuration(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  const remainder = Math.floor(seconds % 60);
  return `${minutes}:${String(remainder).padStart(2, "0")}`;
}

export function LyricsPage() {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Track[]>([]);
  const [selected, setSelected] = useState<Track | null>(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [colour, setColour] = useState("#b58cff");
  const [fontSize, setFontSize] = useState(30);

  async function searchLyrics() {
    if (!query.trim()) return;

    setLoading(true);
    setMessage("");
    setResults([]);
    setSelected(null);

    try {
      const url = new URL("https://lrclib.net/api/search");
      url.searchParams.set("q", query.trim());

      const response = await fetch(url.toString(), {
        headers: { "Lrclib-Client": "Lumora/0.1.0" },
      });

      if (response.status === 429) {
        throw new Error(
          "Too many requests. Please wait before searching again."
        );
      }

      if (!response.ok) {
        throw new Error(`Lyrics service returned ${response.status}`);
      }

      const data: Track[] = await response.json();
      setResults(data);

      if (!data.length) {
        setMessage("No lyrics found. Try another song or artist.");
      }
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Could not search lyrics."
      );
    } finally {
      setLoading(false);
    }
  }

  async function openFloatingLyrics(track: Track) {
    const payload: LyricsPayload = {
      track,
      colour,
      fontSize,
    };

    const encoded = encodeURIComponent(JSON.stringify(payload));

    try {
      // FIX: Wait for the existing window lookup to finish.
      const existing = await WebviewWindow.getByLabel("lyrics");

      if (existing) {
        await existing.close();
      }

      const lyricsWindow = new WebviewWindow("lyrics", {
        url: `index.html?lyrics=1&data=${encoded}`,
        title: "Lumora Lyrics",
        width: 760,
        height: 330,
        minWidth: 420,
        minHeight: 220,
        decorations: false,
        transparent: true,
        alwaysOnTop: true,
        resizable: true,
        visible: true,
        center: true,
        shadow: false,
      });

      lyricsWindow.once("tauri://error", (error) => {
        console.error("Lyrics window error:", error);
        setMessage("Could not open the floating lyrics window.");
      });
    } catch (error) {
      console.error("Could not open lyrics:", error);
      setMessage("Could not open the floating lyrics window.");
    }
  }

  const syncedAvailable = Boolean(selected?.syncedLyrics);

  return (
    <div className="lyrics-page">
      <div className="page-intro">
        <span className="eyebrow">YOUR MUSIC, YOUR WORDS</span>
        <h2>
          Lyrics in <span>motion.</span>
        </h2>
        <p>Bring your favourite lyrics onto your desktop.</p>
      </div>

      <section className="panel lyrics-search-panel">
        <div className="panel-heading">
          <div>
            <span className="eyebrow">LRCLIB LYRICS DATABASE</span>
            <h3>Find a song</h3>
          </div>
          <span className="tag">ONLINE</span>
        </div>

        <form
          className="lyrics-search"
          onSubmit={(event) => {
            event.preventDefault();
            void searchLyrics();
          }}
        >
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search song title or artist..."
          />

          <button type="submit" disabled={loading || !query.trim()}>
            {loading ? "Searching..." : "Search"}
          </button>
        </form>

        {message && <p className="lyrics-message">{message}</p>}

        {results.length > 0 && (
          <div className="lyrics-results">
            {results.map((track) => (
              <button
                key={track.id}
                className={`lyrics-result ${
                  selected?.id === track.id ? "chosen" : ""
                }`}
                onClick={() => setSelected(track)}
              >
                <span className="lyrics-result-art">♫</span>

                <span className="lyrics-result-info">
                  <strong>{track.trackName}</strong>
                  <small>
                    {track.artistName} · {track.albumName || "Unknown album"}
                  </small>
                </span>

                <span className="lyrics-result-duration">
                  {formatDuration(track.duration)}
                </span>
              </button>
            ))}
          </div>
        )}
      </section>

      {selected && (
        <section className="panel lyrics-custom-panel">
          <div className="panel-heading">
            <div>
              <span className="eyebrow">SELECTED TRACK</span>
              <h3>{selected.trackName}</h3>
              <p className="muted">{selected.artistName}</p>
            </div>

            <span className="tag">
              {syncedAvailable ? "TIMED LYRICS" : "PLAIN LYRICS"}
            </span>
          </div>

          <div className="lyrics-style-options">
            <div>
              <label>Text size</label>
              <input
                type="range"
                min="20"
                max="48"
                value={fontSize}
                onChange={(event) =>
                  setFontSize(Number(event.target.value))
                }
              />
              <small>{fontSize}px</small>
            </div>

            <div>
              <label>Glow colour</label>
              <div className="lyrics-colours">
                {[
                  "#b58cff",
                  "#00d9ff",
                  "#ff70c8",
                  "#ffffff",
                  "#72efbd",
                ].map((c) => (
                  <button
                    key={c}
                    className={colour === c ? "active" : ""}
                    style={{ background: c }}
                    onClick={() => setColour(c)}
                    aria-label={`Select ${c}`}
                  />
                ))}
              </div>
            </div>
          </div>

          <div className="lyrics-preview">
            <span className="eyebrow">PREVIEW</span>
            <p style={{ color: colour, fontSize }}>{selected.trackName}</p>
            <small>{selected.artistName}</small>
          </div>

          <button
            className="lyrics-launch"
            onClick={() => void openFloatingLyrics(selected)}
          >
            Open floating lyrics ↗
          </button>

          <p className="muted lyrics-note">
            {syncedAvailable
              ? "Timestamped lyrics are available. The floating window will follow their timestamps."
              : selected.plainLyrics
                ? "Only unsynchronised lyrics are available. They will be displayed as a scrollable lyric sheet."
                : "No readable lyrics are available for this track."}
          </p>
        </section>
      )}
    </div>
  );
}

export function LyricsOverlay() {
  const params = new URLSearchParams(window.location.search);
  const rawData = params.get("data");

  const payload = useMemo(() => {
    try {
      return rawData
        ? (JSON.parse(rawData) as LyricsPayload)
        : null;
    } catch {
      return null;
    }
  }, [rawData]);

  const track = payload?.track;
  const colour = payload?.colour || "#b58cff";
  const fontSize = payload?.fontSize || 30;

  const lines = useMemo(() => {
    if (!track) return [];

    if (track.syncedLyrics) {
      return parseLyrics(track.syncedLyrics);
    }

    return (track.plainLyrics || "")
      .split(/\r?\n/)
      .map((text) => ({ time: 0, text: text.trim() }))
      .filter((line) => line.text);
  }, [track]);

  const [elapsed, setElapsed] = useState(0);
  const [manualIndex, setManualIndex] = useState(0);

  useEffect(() => {
    if (!track?.syncedLyrics) return;

    const start = Date.now();

    const timer = window.setInterval(() => {
      setElapsed((Date.now() - start) / 1000);
    }, 100);

    return () => window.clearInterval(timer);
  }, [track?.id, track?.syncedLyrics]);

  useEffect(() => {
    getCurrentWindow()
      .setIgnoreCursorEvents(false)
      .catch(console.error);
  }, []);

  if (!track) {
    return (
      <div className="lyrics-overlay-error">
        Lyrics could not be loaded.
      </div>
    );
  }

  const activeIndex = track.syncedLyrics
    ? lines.reduce(
        (found, line, index) =>
          line.time <= elapsed ? index : found,
        0
      )
    : manualIndex;

  const activeLine = lines[activeIndex];
  const previousLine = lines[activeIndex - 1];
  const nextLine = lines[activeIndex + 1];

  return (
    <div className="floating-lyrics">
      <header
        className="floating-lyrics-header"
        data-tauri-drag-region
      >
        <div className="floating-brand" data-tauri-drag-region>
          <span className="floating-brand-dot" />
          LUMORA <span>LYRICS</span>
        </div>

        <div className="floating-actions">
          {!track.syncedLyrics && (
            <>
              <button
                onClick={() =>
                  setManualIndex(Math.max(0, manualIndex - 1))
                }
              >
                ‹
              </button>

              <button
                onClick={() =>
                  setManualIndex(
                    Math.min(lines.length - 1, manualIndex + 1)
                  )
                }
              >
                ›
              </button>
            </>
          )}

          <button onClick={() => void getCurrentWindow().minimize()}>
            −
          </button>

          <button onClick={() => void getCurrentWindow().close()}>
            ×
          </button>
        </div>
      </header>

      <main className="floating-lyrics-content">
        <div className="floating-track-info">
          {track.trackName} <span>— {track.artistName}</span>
        </div>

        <div className="lyric-line previous">
          {previousLine?.text || ""}
        </div>

        <div
          className="lyric-line current"
          style={{
            color: colour,
            fontSize: `clamp(22px, ${fontSize / 16}vw, ${fontSize}px)`,
            textShadow: `0 0 12px ${colour}88, 0 0 30px ${colour}55`,
          }}
        >
          {activeLine?.text ||
            (lines.length ? "♪" : "No lyrics available")}
        </div>

        <div className="lyric-line next">
          {nextLine?.text || ""}
        </div>

        <div className="floating-lyrics-footer">
          <span>
            {track.syncedLyrics ? "TIMED LYRICS" : "UNSYNCED LYRICS"}
          </span>
          <span>POWERED BY LRCLIB</span>
        </div>
      </main>
    </div>
  );
}
