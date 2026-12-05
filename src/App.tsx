import SpotifyPage from "./Spotify";
import { LyricsPage, LyricsOverlay } from "./Lyrics";
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import "./App.css";
import Overlay from "./Overlay";
import SessionStudio from "./SessionStudio";

type Page =
  | "Dashboard"
  | "Visualizer"
  | "Lighting"
  | "Spotify"
  | "Lyrics"
  | "Settings"
  | "Session Studio";

const navigation: { name: Page; icon: string }[] = [
  { name: "Dashboard", icon: "⌂" },
  { name: "Visualizer", icon: "〽" },
  { name: "Lighting", icon: "✧" },
  { name: "Spotify", icon: "♫" },
  { name: "Lyrics", icon: "♪" },
  { name: "Session Studio", icon: "◎" },
  { name: "Settings", icon: "⚙" },
];

type OverlaySettings = {
  colour: string;
  lyricColour: string;
  intensity: number;
  effect: string;
};

function Dashboard({ navigate }: { navigate: (page: Page) => void }) {
  return (
    <>
      <div className="hero">
        <div>
          <span className="eyebrow">YOUR DESKTOP. YOUR ATMOSPHERE.</span>
          <h2>Feel the <span>frequency.</span></h2>
          <p>Turn every beat into an immersive visual experience.</p>
        </div>
        <div className="live-badge"><i /> SYSTEM ONLINE</div>
      </div>

      <div className="dashboard-grid">
        <section className="panel spectrum-panel">
          <div className="panel-heading">
            <div>
              <span className="eyebrow">AUDIO ENGINE</span>
              <h3>Sound in motion</h3>
            </div>
            <span className="tag">DEMO</span>
          </div>

          <div className="spectrum">
            {Array.from({ length: 56 }, (_, i) => (
              <div
                key={i}
                className="spectrum-bar"
                style={{
                  height: `${12 + Math.abs(Math.sin(i * 0.43)) * (35 + (i % 8) * 4)}%`,
                  animationDelay: `${i * 0.025}s`,
                }}
              />
            ))}
          </div>

          <div className="panel-footer">
            <span>Audio engine available in Visualizer</span>
            <span>56 BANDS</span>
          </div>
        </section>

        <section className="panel ambient-panel">
          <div className="panel-heading">
            <div>
              <span className="eyebrow">LIGHTING ENGINE</span>
              <h3>Ambient atmosphere</h3>
            </div>
            <span className="live-text">● PREVIEW</span>
          </div>

          <div className="ambient-preview">
            <div className="ambient-glow glow-a" />
            <div className="ambient-glow glow-b" />
            <div className="ambient-glow glow-c" />
            <span>IMMERSIVE MODE</span>
          </div>

          <button className="outline-button" onClick={() => navigate("Lighting")}>
            Open lighting studio ↗
          </button>
        </section>

        <section className="panel music-panel">
          <div className="panel-heading">
            <div>
              <span className="eyebrow">MUSIC INTEGRATION</span>
              <h3>Now playing</h3>
            </div>
            <span className="spotify-symbol">♫</span>
          </div>

          <div className="track">
            <div className="album-placeholder">♫</div>
            <div>
              <strong>No track detected</strong>
              <p>Connect your Spotify account</p>
            </div>
          </div>

          <button className="spotify-button" onClick={() => navigate("Spotify")}>
            Connect Spotify <span>↗</span>
          </button>
        </section>

        <section className="panel status-panel">
          <div className="panel-heading">
            <div>
              <span className="eyebrow">SYSTEM MONITOR</span>
              <h3>Engine status</h3>
            </div>
          </div>

          {[
            ["Desktop engine", "Ready", true],
            ["Audio capture", "Available", true],
            ["Spotify", "Disconnected", false],
            ["Lyrics", "Search available", true],
          ].map(([name, status, ready]) => (
            <div className="status-row" key={String(name)}>
              <span>{name}</span>
              <span className={ready ? "ready" : "pending"}>
                ● {String(status)}
              </span>
            </div>
          ))}
        </section>
      </div>
    </>
  );
}

function Visualizer() {
  const [mode, setMode] = useState("Spectrum");
  const [audioLevel, setAudioLevel] = useState(0);
  const [audioStatus, setAudioStatus] = useState("Starting audio engine...");
  const modes = ["Spectrum", "Waveform", "Pulse"];

  useEffect(() => {
    let active = true;

    invoke<string>("start_audio_capture")
      .then(() => {
        if (active) setAudioStatus("Listening to system audio");
      })
      .catch((error) => {
        if (active) setAudioStatus(`Audio error: ${String(error)}`);
      });

    const timer = window.setInterval(() => {
      invoke<number>("get_audio_level")
        .then((level) => {
          if (active) {
            setAudioLevel(Math.max(0, Math.min(1, level)));
          }
        })
        .catch((error) => {
          if (active) setAudioStatus(`Audio error: ${String(error)}`);
        });
    }, 100);

    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  const percentage = Math.round(audioLevel * 100);

  return (
    <>
      <div className="page-intro">
        <span className="eyebrow">REAL-TIME AUDIO VISUALIZATION</span>
        <h2>See your <span>sound.</span></h2>
        <p>Turn music into movement, colour and energy.</p>
      </div>

      <section className="panel visualizer-page">
        <div className="panel-heading">
          <div>
            <span className="eyebrow">VISUALIZER STUDIO</span>
            <h3>{mode} mode</h3>
          </div>
          <span className="tag">LIVE AUDIO</span>
        </div>

        <div className="large-spectrum">
          {Array.from({ length: 80 }, (_, i) => (
            <div
              key={i}
              className="spectrum-bar"
              style={{
                height: `${Math.max(
                  4,
                  8 + audioLevel * 85 * Math.abs(Math.sin(i * 0.29))
                )}%`,
                animationDelay: `${i * 0.02}s`,
              }}
            />
          ))}
        </div>

        <div className="mode-options">
          {modes.map((item) => (
            <button
              key={item}
              className={mode === item ? "selected" : ""}
              onClick={() => setMode(item)}
            >
              {item}
            </button>
          ))}
        </div>

        <div className="audio-monitor">
          <div className="control-row">
            <label>System audio level</label>
            <strong>{percentage}%</strong>
          </div>

          <div className="audio-meter-track">
            <div
              className="audio-meter-fill"
              style={{ width: `${percentage}%` }}
            />
          </div>

          <p className="muted">{audioStatus}</p>
        </div>
      </section>
    </>
  );
}

function Lighting({
  onToggleOverlay,
  overlayActive,
}: {
  onToggleOverlay: (settings: OverlaySettings) => void;
  overlayActive: boolean;
}) {
  const [enabled, setEnabled] = useState(true);
  const [intensity, setIntensity] = useState(75);
  const [effect, setEffect] = useState("Aurora");
  const [colour, setColour] = useState("#9b65ff");

  const effects = ["Aurora", "Pulse", "Waves", "Comet", "Ribbons", "LSD"];

  return (
    <>
      <div className="page-intro">
        <span className="eyebrow">AMBIENT LIGHTING ENGINE</span>
        <h2>Paint with <span>light.</span></h2>
        <p>Configure your desktop's ambient atmosphere.</p>
      </div>

      <div className="lighting-grid">
        <section className="panel">
          <div className="panel-heading">
            <div>
              <span className="eyebrow">LIVE PREVIEW</span>
              <h3>Screen atmosphere</h3>
            </div>
            <button
              className={`toggle ${enabled ? "on" : ""}`}
              onClick={() => setEnabled(!enabled)}
              aria-label="Toggle lighting"
            >
              <span />
            </button>
          </div>

          <div
            className={`screen-preview ${enabled ? "" : "off"}`}
            style={{ "--light-color": colour } as CSSProperties}
          >
            <div className="screen-inner">
              <span>YOUR DESKTOP</span>
              <strong>{enabled ? "AMBIENT ACTIVE" : "LIGHTING OFF"}</strong>
              <small>PREVIEW</small>
            </div>
          </div>

          <div className="control-row">
            <label>Intensity</label>
            <strong>{intensity}%</strong>
          </div>

          <input
            className="range"
            type="range"
            min="0"
            max="100"
            value={intensity}
            onChange={(e) => setIntensity(Number(e.target.value))}
          />

          <div className="control-row">
            <label>Primary colour</label>
          </div>

          <div className="colour-options">
            {["#9b65ff", "#00d9ff", "#ff4dc4", "#45e6a3", "#ff9c43", "#ffffff"].map((c) => (
              <button
                key={c}
                aria-label={`Choose ${c}`}
                className={colour === c ? "colour selected-colour" : "colour"}
                style={{ background: c }}
                onClick={() => setColour(c)}
              />
            ))}
          </div>

          <button
            className="spotify-button overlay-button"
            disabled={!enabled && !overlayActive}
          onClick={() => onToggleOverlay({ colour, lyricColour: colour, intensity, effect })}
          >
            {overlayActive ? "Turn off desktop overlay" : "Enable desktop overlay"}
          </button>

          <p className="muted">
            Desktop lighting responds to the captured system audio level.
          </p>
        </section>

        <section className="panel">
          <div className="panel-heading">
            <div>
              <span className="eyebrow">EFFECT LIBRARY</span>
              <h3>Choose your effect</h3>
            </div>
          </div>

          <div className="effect-grid">
            {effects.map((item, i) => (
              <button
                key={item}
                className={`effect-card ${effect === item ? "selected" : ""}`}
                onClick={() => setEffect(item)}
              >
                <span className={`effect-art effect-art-${i}`} />
                <strong>{item}</strong>
                <small>{effect === item ? "SELECTED" : "AMBIENT EFFECT"}</small>
              </button>
            ))}
          </div>
        </section>
      </div>
    </>
  );
}

function Spotify({ onToggleOverlay, overlayActive, onOpenStudio }: {
  onToggleOverlay: (settings: OverlaySettings) => void;
  overlayActive: boolean;
  onOpenStudio: () => void;
}) {
  return <SpotifyPage onToggleOverlay={onToggleOverlay} overlayActive={overlayActive} onOpenStudio={onOpenStudio} />;
}
function Settings() {
  const [startup, setStartup] = useState(false);
  const [minimize, setMinimize] = useState(true);
  const [animations, setAnimations] = useState(true);

  const settings = [
    ["Launch at Windows startup", startup, setStartup],
    ["Minimize to system tray", minimize, setMinimize],
    ["Enable interface animations", animations, setAnimations],
  ] as const;

  return (
    <>
      <div className="page-intro">
        <span className="eyebrow">PERSONALIZATION</span>
        <h2>Make it <span>yours.</span></h2>
        <p>Configure your Lumora experience.</p>
      </div>

      <section className="panel settings-panel">
        <span className="eyebrow">GENERAL PREFERENCES</span>
        <h3>Application behaviour</h3>

        {settings.map(([label, value, setter]) => (
          <div className="setting-row" key={label}>
            <span>{label}</span>
            <button
              className={`toggle ${value ? "on" : ""}`}
              onClick={() => setter(!value)}
              aria-label={label}
            >
              <span />
            </button>
          </div>
        ))}

        <p className="muted">
          These are prototype controls. Windows startup and tray integration
          will be implemented later.
        </p>
      </section>
    </>
  );
}

function App() {
  const [activePage, setActivePage] = useState<Page>("Spotify");
  const [collapsed, setCollapsed] = useState(false);
  const [overlayActive, setOverlayActive] = useState(false);
  const overlayRef = useRef<WebviewWindow | null>(null);

  const toggleOverlay = async (settings: OverlaySettings) => {
    if (overlayRef.current) {
      const existing = overlayRef.current;
      overlayRef.current = null;
      setOverlayActive(false);
      void existing.close().catch(console.error);
      return;
    }

    await openOverlay(settings);
  };

  const openOverlay = async (settings: OverlaySettings) => {
    try {
      await invoke("start_audio_capture");
    } catch (error) {
      console.error("Audio capture could not start:", error);
    }

    const params = new URLSearchParams({
      overlay: "1",
      colour: settings.colour,
      lyricColour: settings.lyricColour,
      intensity: String(settings.intensity),
      effect: settings.effect,
    });

    try {
      const overlay = new WebviewWindow("overlay", {
        url: `index.html?${params.toString()}`,
        title: "",
        width: 1280,
        height: 720,
        fullscreen: true,
        transparent: true,
        decorations: false,
        alwaysOnTop: true,
        skipTaskbar: true,
        resizable: false,
        focus: true,
        visible: true,
        shadow: false,
      });

      overlayRef.current = overlay;
      overlay.once("tauri://destroyed", () => {
        if (overlayRef.current === overlay) {
          overlayRef.current = null;
          setOverlayActive(false);
        }
      });
      overlay.once("tauri://created", () => setOverlayActive(true));
      overlay.once("tauri://error", (error) => {
        console.error("Could not create Lumora overlay:", error);
        overlayRef.current = null;
        setOverlayActive(false);
      });
    } catch (error) {
      console.error("Could not create Lumora overlay:", error);
      overlayRef.current = null;
      setOverlayActive(false);
    }
  };

  const applyScene = async (settings: OverlaySettings) => {
    if (overlayRef.current) {
      const current = overlayRef.current;
      overlayRef.current = null;
      setOverlayActive(false);
      await current.close().catch(() => undefined);
    }
    await openOverlay(settings);
  };

  const windowParams = new URLSearchParams(window.location.search);

  if (windowParams.get("lyrics") === "1") {
    return <LyricsOverlay />;
  }

  if (windowParams.get("overlay") === "1") {
    return <Overlay />;
  }

  const pageContent = {
    Dashboard: <Dashboard navigate={setActivePage} />,
    Visualizer: <Visualizer />,
    Lighting: (
      <Lighting
        onToggleOverlay={toggleOverlay}
        overlayActive={overlayActive}
      />
    ),
    Spotify: <Spotify onToggleOverlay={toggleOverlay} overlayActive={overlayActive} onOpenStudio={() => setActivePage("Session Studio")} />,
    Lyrics: <LyricsPage />,
    "Session Studio": <SessionStudio onBack={() => setActivePage("Spotify")} onApply={applyScene} overlayActive={overlayActive} />,
    Settings: <Settings />,
  };

  return (
    <div className={`app ${collapsed ? "sidebar-collapsed" : ""} ${activePage === "Spotify" ? "spotify-shell" : ""}`}>
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-icon">L</div>
          {!collapsed && (
            <>
              <span className="brand-name">lumora</span>
              <span className="version">BETA</span>
            </>
          )}
        </div>

        <button
          className="collapse-button"
          onClick={() => setCollapsed(!collapsed)}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        >
          {collapsed ? "»" : "«"}
        </button>

        <div className="nav-label">{!collapsed && "WORKSPACE"}</div>

        <nav>
          {navigation.map((item) => (
            <button
              key={item.name}
              title={collapsed ? item.name : ""}
              className={`nav-item ${activePage === item.name ? "active" : ""}`}
              onClick={() => setActivePage(item.name)}
            >
              <span className="nav-icon">{item.icon}</span>
              {!collapsed && <span>{item.name}</span>}
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <i className="status-dot" />
          {!collapsed && (
            <>
              <span>System ready</span>
              <small>v0.1.0</small>
            </>
          )}
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div>
            <span className="breadcrumb">LUMORA / WORKSPACE</span>
            <h1>{activePage}</h1>
          </div>

          <div className="topbar-right">
            <span className="connection">
              <i className="status-dot" /> LOCAL ENGINE
            </span>
            <div className="avatar">L</div>
          </div>
        </header>

        <section className="content" key={activePage}>
          {pageContent[activePage]}

          <footer className="footer">
            <span>LUMORA DESKTOP</span>
            <span>ENGINEERED FOR YOUR FREQUENCY.</span>
          </footer>
        </section>
      </main>
    </div>
  );
}

export default App;
