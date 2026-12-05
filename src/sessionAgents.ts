export type ContextSource = "memory" | "knowledge" | "conversation" | "meko";

export type Evidence = {
  id: string;
  source: ContextSource;
  title: string;
  text: string;
  score?: number;
};

export type ListeningTrack = {
  title: string;
  artist: string;
  album?: string;
};

export type SceneChoice = {
  colour: string;
  effect: string;
  intensity: number;
  mood: string;
};

export type AgentStep = {
  name: string;
  role: string;
  status: "complete" | "checked";
  summary: string;
  detail: string;
  evidenceIds: string[];
};

export type SessionDecision = {
  id: string;
  createdAt: string;
  request: string;
  track: ListeningTrack | null;
  scene: SceneChoice;
  explanation: string;
  confidence: number;
  evidence: Evidence[];
  steps: AgentStep[];
  isDemo: boolean;
  conversationId?: string;
  artifactHash?: string;
  learningSaved?: boolean;
};

const palettes = [
  { colour: "#8BA8FF", words: ["blue", "ocean", "sky", "cool", "calm", "focus", "study"] },
  { colour: "#B79BFF", words: ["purple", "violet", "dream", "float", "ambient", "soft"] },
  { colour: "#F1A66E", words: ["warm", "amber", "gold", "sunset", "cozy", "orange"] },
  { colour: "#66D8C3", words: ["green", "teal", "forest", "fresh", "nature"] },
  { colour: "#ED8FBD", words: ["pink", "rose", "romantic", "bright", "joy"] },
  { colour: "#A9C0CF", words: ["white", "silver", "neutral", "minimal"] },
];

const effectWords: Record<string, string> = {
  aurora: "Aurora",
  wave: "Waves",
  waves: "Waves",
  comet: "Comet",
  ribbon: "Ribbons",
  ribbons: "Ribbons",
  pulse: "Pulse",
};

function words(value: string): string[] {
  return value.toLocaleLowerCase().match(/[a-z0-9]+/g) ?? [];
}

function collectEvidence(value: unknown, sourceHint: ContextSource = "meko", output: Evidence[] = [], seen = new Set<string>()) {
  if (Array.isArray(value)) {
    value.forEach((item) => collectEvidence(item, sourceHint, output, seen));
    return output;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.length > 24 && !trimmed.startsWith("{")) {
      const key = `${sourceHint}:${trimmed}`;
      if (!seen.has(key)) {
        seen.add(key);
        output.push({ id: `evidence-${output.length + 1}`, source: sourceHint, title: sourceTitle(sourceHint), text: trimmed });
      }
    }
    return output;
  }
  if (!value || typeof value !== "object") return output;

  const object = value as Record<string, unknown>;
  const nextSource = sourceFrom(object.source ?? object.type ?? object.bucket, sourceHint);
  const textValue = [object.text, object.content, object.snippet, object.summary, object.memory, object.answer]
    .find((candidate) => typeof candidate === "string") as string | undefined;
  if (textValue) {
    const content = textValue.trim();
    if (content.length > 12) {
      const key = `${nextSource}:${content}`;
      if (!seen.has(key)) {
        seen.add(key);
        output.push({
          id: `evidence-${output.length + 1}`,
          source: nextSource,
          title: typeof object.title === "string" ? object.title : sourceTitle(nextSource),
          text: content,
          score: typeof object.score === "number" ? object.score : undefined,
        });
      }
    }
  }

  for (const [key, child] of Object.entries(object)) {
    if (["text", "content", "snippet", "summary", "memory", "answer"].includes(key)) continue;
    const childSource = sourceFrom(key, nextSource);
    collectEvidence(child, childSource, output, seen);
  }
  return output;
}

function sourceFrom(value: unknown, fallback: ContextSource): ContextSource {
  const name = String(value ?? "").toLowerCase();
  if (name.includes("memory")) return "memory";
  if (name.includes("knowledge")) return "knowledge";
  if (name.includes("conversation")) return "conversation";
  return fallback;
}

function sourceTitle(source: ContextSource) {
  switch (source) {
    case "memory": return "Shared listening memory";
    case "knowledge": return "Knowledge base";
    case "conversation": return "Past session";
    default: return "Meko context";
  }
}

export function parseMekoEvidence(context: unknown): Evidence[] {
  const evidence = collectEvidence(context);
  return evidence.slice(0, 8);
}

function hasPhrase(text: string, phrases: string[]) {
  const normalized = text.toLocaleLowerCase();
  return phrases.some((phrase) => normalized.includes(phrase));
}

function compact(value: string, max = 118) {
  const clean = value.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

export function planListeningSession(
  request: string,
  track: ListeningTrack | null,
  evidence: Evidence[],
  isDemo = false,
): SessionDecision {
  const requestWords = words(request);
  const requestText = requestWords.join(" ");
  const contextText = evidence.map((item) => item.text).join(" ").toLocaleLowerCase();
  const combined = `${requestText} ${contextText}`;
  const noFlash = hasPhrase(request.toLocaleLowerCase(), ["no flash", "no flashing", "no strobe", "no flicker", "without flashing"]);
  const lowLight = hasPhrase(request.toLocaleLowerCase(), ["dim", "low light", "subtle", "not too bright", "dark room"]);
  const energetic = hasPhrase(request.toLocaleLowerCase(), ["energ", "upbeat", "party", "hype", "dance", "bold"]);
  const restful = hasPhrase(request.toLocaleLowerCase(), ["calm", "quiet", "wind down", "unwind", "rest", "sleep", "study", "focus", "soft"]);
  const mood = restful ? "settled" : energetic ? "uplifting" : "immersive";

  const requestPalette = palettes.find((palette) => palette.words.some((word) => requestWords.includes(word)));
  const memoryPalette = palettes.find((palette) => palette.words.some((word) => combined.includes(word)));
  const palette = requestPalette ?? memoryPalette ?? palettes[1];

  let effect = "Aurora";
  for (const [word, name] of Object.entries(effectWords)) {
    if (requestWords.includes(word)) effect = name;
  }
  if (restful && effect === "Pulse") effect = "Waves";
  if (noFlash && effect === "Pulse") effect = "Aurora";

  let intensity = energetic ? 74 : restful ? 42 : 56;
  if (lowLight) intensity = Math.min(intensity, 34);
  if (noFlash) intensity = Math.min(intensity, 55);
  intensity = Math.max(24, Math.min(78, intensity));

  const sourceIds = evidence.slice(0, 3).map((item) => item.id);
  const trackText = track ? `${track.title} by ${track.artist}` : "no active Spotify track";
  const contextSummary = evidence.length
    ? `Meko returned ${evidence.length} relevant ${evidence.length === 1 ? "source" : "sources"}. ${compact(evidence[0].text, 92)}`
    : "Meko found no saved listening context for this request, so the plan follows the current request only.";
  const reason = `${restful ? "A softer, settled scene" : energetic ? "A more energetic scene" : "An immersive scene"} fits “${compact(request, 72)}”. ${requestPalette ? "The requested palette takes priority." : memoryPalette ? "A matching colour preference from shared context informed the palette." : "No colour preference matched, so a balanced violet palette is used."} ${noFlash ? "The no-flash constraint is enforced." : "The selected effect stays within Lumora’s ambient effect set."}`;

  const steps: AgentStep[] = [
    {
      name: "Intent analyst",
      role: "Request and constraints",
      status: "complete",
      summary: `${mood[0].toUpperCase()}${mood.slice(1)} listening intent`,
      detail: `Parsed the request against ${trackText}. ${noFlash ? "Added a strict no-flash rule." : "No explicit flash restriction was given."} ${lowLight ? "A low-light ceiling was requested." : "Brightness can follow the requested energy."}`,
      evidenceIds: [],
    },
    {
      name: "Context scout",
      role: "Shared memory and knowledge",
      status: "complete",
      summary: evidence.length ? `Used ${evidence.length} retrieved source${evidence.length === 1 ? "" : "s"}` : "No stored context matched",
      detail: contextSummary,
      evidenceIds: sourceIds,
    },
    {
      name: "Atmosphere composer",
      role: "Scene recommendation",
      status: "complete",
      summary: `${effect} · ${palette.colour} · ${intensity}%`,
      detail: `Selected a ${mood} atmosphere. ${requestPalette ? "The user's current request set the colour." : memoryPalette ? "A colour preference in shared context influenced the colour." : "A balanced violet palette is the neutral fallback."} Intensity is capped at ${intensity}% to respect the stated limits.`,
      evidenceIds: requestPalette ? [] : sourceIds.slice(0, 1),
    },
    {
      name: "Decision auditor",
      role: "Policy and trace check",
      status: "checked",
      summary: noFlash && effect === "Pulse" ? "Adjusted unsafe effect" : "Constraints passed",
      detail: noFlash
        ? `Checked the no-flash constraint and selected ${effect}. Brightness is limited to ${intensity}%. No playback controls were changed.`
        : `Confirmed ${effect} is an available Lumora effect, intensity is within the supported range, and the plan only changes the atmosphere after you apply it.`,
      evidenceIds: [],
    },
  ];

  return {
    id: globalThis.crypto?.randomUUID?.() ?? `session-${Date.now()}`,
    createdAt: new Date().toISOString(),
    request,
    track,
    scene: { colour: palette.colour, effect, intensity, mood },
    explanation: reason,
    confidence: evidence.length ? 91 : 78,
    evidence,
    steps,
    isDemo,
  };
}

export function demoEvidence(): Evidence[] {
  return [
    {
      id: "demo-memory-1",
      source: "memory",
      title: "Shared listening memory",
      text: "For late-night focus sessions, the listener prefers muted ocean blues, smooth movement, and brightness below 50%.",
      score: 0.94,
    },
    {
      id: "demo-knowledge-1",
      source: "knowledge",
      title: "Lumora atmosphere guide",
      text: "Aurora and Waves use gradual transitions. Pulse has stronger beat-synced changes and should be avoided when a listener asks for no flashing.",
      score: 0.88,
    },
    {
      id: "demo-conversation-1",
      source: "conversation",
      title: "Past session",
      text: "Last study session was marked as a good fit with soft movement and low contrast.",
      score: 0.83,
    },
  ];
}

export function auditSummary(decision: SessionDecision) {
  return {
    product: "Lumora Session Studio",
    challenge: "ContextCon 07 — Show Your Work",
    decisionId: decision.id,
    createdAt: decision.createdAt,
    request: decision.request,
    track: decision.track,
    recommendation: decision.scene,
    explanation: decision.explanation,
    confidence: decision.confidence,
    evidence: decision.evidence,
    agents: decision.steps,
    mode: decision.isDemo ? "offline_demo" : "meko_live",
  };
}
