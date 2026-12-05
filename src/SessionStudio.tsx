import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  auditSummary,
  demoEvidence,
  parseMekoEvidence,
  planListeningSession,
  type Evidence,
  type ListeningTrack,
  type SessionDecision,
} from "./sessionAgents";

type SpotifyTrack = {
  title: string;
  artists: string;
  album: string;
};

type SessionStudioProps = {
  onBack: () => void;
  onApply: (settings: { colour: string; lyricColour: string; intensity: number; effect: string }) => void;
  overlayActive: boolean;
};

function SessionStudio({ onBack, onApply, overlayActive }: SessionStudioProps) {
  const [request, setRequest] = useState("Calm focus, muted blue, and no flashing");
  const [track, setTrack] = useState<SpotifyTrack | null>(null);
  const [trackStatus, setTrackStatus] = useState("Checking Spotify…");
  const [apiKey, setApiKey] = useState("");
  const [datapackId, setDatapackId] = useState("");
  const [mekoStatus, setMekoStatus] = useState("Optional · offline demo is ready");
  const [decision, setDecision] = useState<SessionDecision | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let cancelled = false;
    invoke<SpotifyTrack | null>("get_spotify_playback")
      .then((currentTrack) => {
        if (cancelled) return;
        setTrack(currentTrack);
        setTrackStatus(currentTrack ? "Spotify track attached" : "No active Spotify track");
      })
      .catch(() => {
        if (!cancelled) {
          setTrack(null);
          setTrackStatus("Connect Spotify to include the current track");
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const createPlan = async () => {
    const prompt = request.trim();
    if (!prompt) {
      setError("Describe the atmosphere you want first.");
      return;
    }

    setBusy(true);
    setError("");
    setNotice("");
    try {
      let evidence: Evidence[];
      let conversationId: string | undefined;
      let isDemo = true;

      if (apiKey.trim() || datapackId.trim()) {
        if (!apiKey.trim() || !datapackId.trim()) {
          throw new Error("Enter both the Meko API key and datapack ID, or leave both empty for the offline demo.");
        }

        const result = await invoke<{ conversation_id: string; context: unknown }>("meko_start_session", {
          apiKey: apiKey.trim(),
          datapackId: datapackId.trim(),
          query: `${prompt}${track ? ` Current track: ${track.title} by ${track.artists}.` : ""}`,
        });
        evidence = parseMekoEvidence(result.context);
        conversationId = result.conversation_id;
        isDemo = false;
        setMekoStatus("Connected · live context used");
      } else {
        evidence = demoEvidence();
        setMekoStatus("Offline demo · no credentials sent");
      }

      const listeningTrack: ListeningTrack | null = track
        ? { title: track.title, artist: track.artists, album: track.album }
        : null;
      setDecision({
        ...planListeningSession(prompt, listeningTrack, evidence, isDemo),
        conversationId,
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  const testMeko = async () => {
    if (!apiKey.trim() || !datapackId.trim()) {
      setError("Enter both Meko fields before testing the connection.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await invoke("meko_test_connection", { apiKey: apiKey.trim(), datapackId: datapackId.trim() });
      setMekoStatus("Connected · datapack is ready");
      setNotice("Meko connection succeeded.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setMekoStatus("Connection failed");
    } finally {
      setBusy(false);
    }
  };

  const recordDecision = async () => {
    if (!decision?.conversationId || decision.isDemo) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await invoke("meko_record_session", {
        apiKey: apiKey.trim(),
        datapackId: datapackId.trim(),
        conversationId: decision.conversationId,
        input: decision.request,
        output: decision.explanation,
        reasoning: decision.steps.map((step) => `${step.name}: ${step.detail}`).join("\n"),
        auditJson: JSON.stringify(auditSummary(decision), null, 2),
      });
      setNotice("Session decision and audit saved to Meko.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="session-studio">
      <header className="studio-header">
        <div>
          <button className="studio-back" onClick={onBack}>← Back to Spotify</button>
          <span className="eyebrow">LISTENING SESSION DESIGNER</span>
          <h2>Set the <span>atmosphere.</span></h2>
          <p>Describe the moment. Lumora will show its reasoning before you apply a scene.</p>
        </div>
        <div className={`studio-overlay-status ${overlayActive ? "is-active" : ""}`}>
          <i /> {overlayActive ? "OVERLAY ACTIVE" : "OVERLAY OFF"}
        </div>
      </header>

      <div className="studio-grid">
        <section className="panel studio-input-panel">
          <div className="panel-heading">
            <div>
              <span className="eyebrow">YOUR LISTENING INTENT</span>
              <h3>What should it feel like?</h3>
            </div>
            <span className="studio-note">REQUEST FIRST</span>
          </div>

          <label className="studio-field">
            <span>Describe a mood, colour, effect, or constraint</span>
            <textarea
              rows={5}
              maxLength={500}
              value={request}
              onChange={(event) => setRequest(event.target.value)}
              placeholder="For example: calm focus, dim teal waves, no flashing"
            />
            <small>{request.length}/500</small>
          </label>

          <div className="studio-track">
            <span className="studio-track-icon">♫</span>
            <div>
              <strong>{track ? `${track.title} · ${track.artists}` : "No track attached"}</strong>
              <span>{track ? track.album : trackStatus}</span>
            </div>
            <span className="studio-track-state">{track ? "SPOTIFY" : "OPTIONAL"}</span>
          </div>

          <button className="spotify-button studio-generate" onClick={() => void createPlan()} disabled={busy}>
            {busy ? "Working…" : "Build a scene"}
            <span>↗</span>
          </button>

          <details className="studio-meko">
            <summary>
              <span>Use shared Meko context</span>
              <small>{mekoStatus}</small>
            </summary>
            <p>Optional. Without credentials, the offline demo runs locally. Meko fields stay in memory and are sent only when you choose a live action.</p>
            <label className="studio-field">
              <span>Meko API key</span>
              <input type="password" autoComplete="off" value={apiKey} onChange={(event) => setApiKey(event.target.value)} placeholder="mko_tkn_…" />
            </label>
            <label className="studio-field">
              <span>Datapack ID</span>
              <input value={datapackId} onChange={(event) => setDatapackId(event.target.value)} placeholder="Your Meko datapack" />
            </label>
            <button className="outline-button studio-test" onClick={() => void testMeko()} disabled={busy}>
              Test Meko connection
            </button>
          </details>

          {error && <p className="studio-message error" role="alert">{error}</p>}
          {notice && <p className="studio-message success" role="status">{notice}</p>}
        </section>

        <section className="panel studio-result-panel" aria-live="polite">
          {!decision ? (
            <div className="studio-empty">
              <div className="studio-orbit">✧</div>
              <span className="eyebrow">YOUR SCENE WILL APPEAR HERE</span>
              <p>Start with the feeling you want. Your current request always takes priority over saved context.</p>
            </div>
          ) : (
            <>
              <div className="panel-heading studio-result-heading">
                <div>
                  <span className="eyebrow">{decision.isDemo ? "OFFLINE DEMO" : "MEKO CONTEXT"}</span>
                  <h3>Your listening scene</h3>
                </div>
                <span className="studio-confidence">{decision.confidence}% CONFIDENCE</span>
              </div>

              <div className="studio-scene-card" style={{ "--scene-colour": decision.scene.colour } as React.CSSProperties}>
                <div className="studio-scene-glow" />
                <div className="studio-scene-details">
                  <span>{decision.scene.mood.toUpperCase()} ATMOSPHERE</span>
                  <strong>{decision.scene.effect}</strong>
                  <small>{decision.scene.intensity}% intensity · {decision.scene.colour}</small>
                </div>
                <span className="studio-scene-spark">✦</span>
              </div>

              <p className="studio-explanation">{decision.explanation}</p>

              <div className="studio-steps">
                {decision.steps.map((step, index) => (
                  <details key={step.name} className="studio-step" open={index === 0}>
                    <summary>
                      <span className="studio-step-number">0{index + 1}</span>
                      <span className="studio-step-name"><strong>{step.name}</strong><small>{step.role}</small></span>
                      <span className="studio-step-status">{step.status === "checked" ? "CHECKED" : "READY"}</span>
                    </summary>
                    <p>{step.detail}</p>
                  </details>
                ))}
              </div>

              {decision.evidence.length > 0 && (
                <details className="studio-evidence">
                  <summary>Evidence used <span>{decision.evidence.length} sources</span></summary>
                  {decision.evidence.map((item) => (
                    <article key={item.id}>
                      <span>{item.title}</span>
                      <p>{item.text}</p>
                    </article>
                  ))}
                </details>
              )}

              <div className="studio-actions">
                <button
                  className="spotify-button"
                  onClick={() => onApply({
                    colour: decision.scene.colour,
                    lyricColour: decision.scene.colour,
                    intensity: decision.scene.intensity,
                    effect: decision.scene.effect,
                  })}
                >
                  {overlayActive ? "Update desktop atmosphere" : "Apply to desktop overlay"}
                  <span>↗</span>
                </button>
                {decision.conversationId && !decision.isDemo && (
                  <button className="outline-button" onClick={() => void recordDecision()} disabled={busy}>
                    Save session audit to Meko
                  </button>
                )}
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}

export default SessionStudio;
