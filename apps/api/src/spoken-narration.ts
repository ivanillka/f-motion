import { createHash, randomUUID } from "node:crypto";
import type { ProjectSnapshot, SpokenAudioRef, Voiceover } from "@f-engine/contracts";
import {
  SPOKEN_VOICE,
  spokenCaption,
  spokenLineKey,
  spokenLineSlots,
  spokenLinesToGenerate,
  spokenMixKey,
  spokenNarrationReady,
  spokenSceneTiming,
  spokenTimelineMs,
  type SpokenSceneTiming
} from "@f-engine/reel-engine";
import type { PostgresMediaRepository, PrivateObjectStore } from "./media-storage.js";
import { FalImageError, FalProviderError } from "@f-engine/fal-host";
import { measureTake, mixSpokenTimeline } from "./speech-wav.js";

/** One spoken line, always SPOKEN_VOICE. Callers do not pick another engine. */
export interface SpokenSynthesisRequest {
  text: string;
  endpoint: typeof SPOKEN_VOICE.endpoint;
  voice: typeof SPOKEN_VOICE.voice;
  speed: typeof SPOKEN_VOICE.speed;
}

export type SpokenSynthesizer = (request: SpokenSynthesisRequest) => Promise<Uint8Array>;

export class SpokenVoiceUnavailableError extends Error {
  constructor() {
    super("spoken voice unavailable");
    this.name = "SpokenVoiceUnavailableError";
  }
}

/**
 * Why a read could not hand back the spoken voice. The read still answers 200:
 * the host keeps playing the stills and reads the project again for the voice.
 * A slow queue reports "preparing"; a provider hiccup reports its own code.
 */
export type SpokenVoiceReason =
  | "provider_unavailable"
  | "rate_limited"
  | "credential"
  | "not_connected"
  | "invalid_request"
  | "unsafe_output"
  | "preparing";

export interface SpokenVoiceStatus {
  attached: boolean;
  /** Every Spoken line for this cut is spoken and mixed. */
  ready: boolean;
  /** Spoken lines stored on the project; a retry reuses them. */
  lines: number;
  reason?: SpokenVoiceReason;
}

/** What a read can say about the voice without calling FAL again. */
export function spokenVoiceStatus(project: ProjectSnapshot, reason?: SpokenVoiceReason): SpokenVoiceStatus {
  const attached = Boolean(project.brief.voiceover?.media_id);
  const lines = (project.brief.spoken_audio ?? []).filter((ref) => ref.role === "line").length;
  return {
    attached,
    ready: spokenNarrationReady(project),
    lines,
    ...(!attached && reason ? { reason } : {})
  };
}

/**
 * A provider hiccup is a voice status, not a failed read. undefined means the
 * caller still has to see the error.
 */
export function spokenVoiceReasonFromError(error: unknown): SpokenVoiceReason | undefined {
  if (error instanceof FalImageError) return error.code;
  if (error instanceof FalProviderError) {
    return error.code === "unavailable" ? "provider_unavailable" : "credential";
  }
  if (error instanceof SpokenVoiceUnavailableError) return "not_connected";
  if (error instanceof KokoroVoiceError) return error.reason;
  return undefined;
}

const inflightLines = new Map<string, Promise<{ mediaId: string; bytes: Uint8Array }>>();

export interface SpokenAudioStore {
  putWav(ownerId: string, projectId: string, bytes: Uint8Array): Promise<string>;
  readWav(ownerId: string, projectId: string, mediaId: string): Promise<Uint8Array | undefined>;
}

const MAX_WAV_BYTES = 8_000_000;

export class KokoroVoiceError extends Error {
  readonly reason: SpokenVoiceReason;

  constructor(reason: SpokenVoiceReason) {
    super("kokoro voice failed");
    this.name = "KokoroVoiceError";
    this.reason = reason;
  }
}

function isWavHeader(bytes: Uint8Array): boolean {
  return bytes.length >= 12
    && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x41 && bytes[10] === 0x56 && bytes[11] === 0x45;
}

function kokoroReasonForStatus(status: number): SpokenVoiceReason {
  if (status === 429) return "rate_limited";
  if (status === 400 || status === 422) return "invalid_request";
  if (status >= 500) return "provider_unavailable";
  return "provider_unavailable";
}

/** Self-hosted Kokoro 82M (OpenAI-compatible /v1/audio/speech). No FAL credential. */
export function createKokoroSynthesizer(
  baseUrl: string,
  requestImpl: typeof fetch,
  timeoutMs: number
): SpokenSynthesizer {
  const root = baseUrl.replace(/\/+$/u, "");
  const url = `${root}/v1/audio/speech`;
  return async (request) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      let response: Response;
      try {
        response = await requestImpl(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            model: "kokoro",
            input: request.text,
            voice: SPOKEN_VOICE.voice,
            speed: SPOKEN_VOICE.speed,
            response_format: "wav"
          }),
          signal: controller.signal
        });
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") {
          throw new KokoroVoiceError("provider_unavailable");
        }
        throw new KokoroVoiceError("provider_unavailable");
      }
      if (!response.ok) {
        throw new KokoroVoiceError(kokoroReasonForStatus(response.status));
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.byteLength === 0 || bytes.byteLength > MAX_WAV_BYTES || !isWavHeader(bytes)) {
        throw new KokoroVoiceError("unsafe_output");
      }
      return bytes;
    } finally {
      clearTimeout(timer);
    }
  };
}

/** Object storage plus a ready media row. Preview and export already play that row. */
export function spokenAudioFromMedia(
  repository: PostgresMediaRepository,
  store: Pick<PrivateObjectStore, "put" | "read">
): SpokenAudioStore {
  return {
    async putWav(ownerId, projectId, bytes) {
      const id = randomUUID();
      const sealedObjectKey = `projects/${projectId}/media-sealed/${id}`;
      const uploaded = await store.put(sealedObjectKey, bytes, "audio/wav", bytes.byteLength);
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      await repository.pool.query(
        `INSERT INTO "MediaAsset"
           (id, "ownerId", "projectId", "quarantineObjectKey", "sealedObjectKey", "sealedEtag",
            "sealedVersionId", "sealedSha256", state, "declaredType", "maxBytes", detected, attribution)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'ready',$9,$10,$11,$12)`,
        [
          id,
          ownerId,
          projectId,
          `projects/${projectId}/media-quarantine/${id}`,
          sealedObjectKey,
          uploaded.etag,
          uploaded.versionId ?? null,
          sha256,
          "audio/wav",
          bytes.byteLength,
          JSON.stringify({ type: "audio/wav", bytes: bytes.byteLength }),
          JSON.stringify({ source: "spoken", generatedAt: new Date().toISOString() })
        ]
      );
      return id;
    },
    async readWav(ownerId, projectId, mediaId) {
      const asset = await repository.get(ownerId, projectId, mediaId);
      if (!asset || asset.state !== "ready" || !asset.sealedObjectKey) return undefined;
      try {
        return await store.read(asset.sealedObjectKey, MAX_WAV_BYTES);
      } catch {
        return undefined;
      }
    }
  };
}

function cachedLines(project: ProjectSnapshot): Map<string, string> {
  const lines = new Map<string, string>();
  for (const item of project.brief.spoken_audio ?? []) {
    if (item.role === "line") lines.set(item.key, item.media_id);
  }
  return lines;
}

function nextSpokenAudio(
  previous: readonly SpokenAudioRef[],
  lines: readonly SpokenAudioRef[],
  mix: SpokenAudioRef
): SpokenAudioRef[] {
  const current = new Set(lines.map((item) => item.key));
  const kept = previous.filter((item) => item.role === "line" && !current.has(item.key));
  const room = Math.max(0, 23 - lines.length);
  return [...lines, ...kept.slice(0, room), mix];
}

function voiceRequest(text: string): SpokenSynthesisRequest {
  return {
    text,
    endpoint: SPOKEN_VOICE.endpoint,
    voice: SPOKEN_VOICE.voice,
    speed: SPOKEN_VOICE.speed
  };
}

/**
 * Attach timeline narration for Spoken captions.
 * Each line is SPOKEN_VOICE speaking that caption. A stored line is reused,
 * so a second open does not synthesize. User-owned voice-over (no spoken_key)
 * is left in place.
 *
 * The scene beat is the clock: a scene keeps its own length and the take plays
 * inside it, with cues that start and end with the audio. A scene grows to the
 * take plus a short breath only when the take is longer than the beat. The
 * scene timing is saved with the mix, so preview, export, and a later open all
 * read the same clock.
 */
export async function ensureSpokenVoiceover(
  ownerId: string,
  project: ProjectSnapshot,
  audio: SpokenAudioStore,
  save: (
    base: ProjectSnapshot,
    voiceover: Voiceover | null,
    spokenAudio: SpokenAudioRef[],
    sceneTiming?: SpokenSceneTiming[]
  ) => ProjectSnapshot | Promise<ProjectSnapshot>,
  synthesize?: SpokenSynthesizer
): Promise<{ project: ProjectSnapshot; generated: number }> {
  if (spokenNarrationReady(project)) return { project, generated: 0 };
  const slots = spokenLineSlots(project.scenes);
  const voice = project.brief.voiceover;
  const offset_ms = voice?.spoken_key ? voice.offset_ms : 0;
  const level = voice?.spoken_key ? voice.level : 1;
  let snapshot = project;
  const cache = cachedLines(snapshot);
  const missing = new Set(spokenLinesToGenerate(slots, [...cache.keys()]));
  if (missing.size > 0 && !synthesize) throw new SpokenVoiceUnavailableError();
  const wavs = new Map<string, Uint8Array>();
  let generated = 0;
  for (const slot of slots) {
    if (wavs.has(slot.key)) continue;
    const mediaId = cache.get(slot.key);
    const stored = !missing.has(slot.key) && mediaId
      ? await audio.readWav(ownerId, snapshot.id, mediaId)
      : undefined;
    if (stored) {
      wavs.set(slot.key, stored);
      continue;
    }
    const fresh = await speakLine(ownerId, snapshot.id, slot.key, slot.text, audio, synthesize!);
    cache.set(slot.key, fresh.mediaId);
    wavs.set(slot.key, fresh.bytes);
    generated += 1;
    const lines = lineRefs(cache, slots);
    snapshot = await save(
      snapshot,
      null,
      nextSpokenAudio(snapshot.brief.spoken_audio ?? [], lines, { role: "mix", key: slot.key, media_id: fresh.mediaId })
        .filter((item) => item.role === "line")
    );
  }
  // A scene keeps its own beat. Each take plays inside its scene and its cues
  // start and end with the audio instead of the word-count guess; the scene
  // grows only when the take plus the breath is longer than the beat.
  const takes = new Map<string, number>();
  for (const [key, wav] of wavs) takes.set(key, measureTake(wav).durationMs);
  const timing: SpokenSceneTiming[] = [];
  const timed = snapshot.scenes.map((scene) => {
    const text = spokenCaption(scene);
    if (!text) return scene;
    const takeMs = takes.get(spokenLineKey(text));
    if (takeMs === undefined) return scene;
    const patch = spokenSceneTiming(scene, takeMs);
    timing.push(patch);
    return { ...scene, duration_ms: patch.duration_ms, caption_cues: patch.caption_cues };
  });
  const mixKey = spokenMixKey(timed);
  const previousMix = snapshot.brief.spoken_audio?.find((item) => item.role === "mix" && item.key === mixKey);
  if (previousMix) {
    const saved = await save(snapshot, {
      media_id: previousMix.media_id,
      offset_ms,
      level,
      spoken_key: mixKey
    }, snapshot.brief.spoken_audio ?? [], timing);
    return { project: saved, generated };
  }
  const mixed = mixSpokenTimeline(spokenTimelineMs(timed), spokenLineSlots(timed), wavs);
  const mixId = await audio.putWav(ownerId, snapshot.id, mixed);
  const lines = lineRefs(cache, slots);
  const saved = await save(snapshot, {
    media_id: mixId,
    offset_ms,
    level,
    spoken_key: mixKey
  }, nextSpokenAudio(snapshot.brief.spoken_audio ?? [], lines, { role: "mix", key: mixKey, media_id: mixId }), timing);
  return { project: saved, generated };
}

function lineRefs(cache: Map<string, string>, slots: readonly { key: string }[]): SpokenAudioRef[] {
  const lines: SpokenAudioRef[] = [];
  const seen = new Set<string>();
  for (const slot of slots) {
    if (seen.has(slot.key)) continue;
    seen.add(slot.key);
    const mediaId = cache.get(slot.key);
    if (mediaId) lines.push({ role: "line", key: slot.key, media_id: mediaId });
  }
  return lines;
}

/** One provider call per line, shared by overlapping opens. The stored bytes are the take. */
function speakLine(
  ownerId: string,
  projectId: string,
  key: string,
  text: string,
  audio: SpokenAudioStore,
  synthesize: SpokenSynthesizer
): Promise<{ mediaId: string; bytes: Uint8Array }> {
  const id = `${ownerId}:${projectId}:${key}`;
  const existing = inflightLines.get(id);
  if (existing) return existing;
  const pending = (async () => {
    const bytes = await synthesize(voiceRequest(text));
    const mediaId = await audio.putWav(ownerId, projectId, bytes);
    return { mediaId, bytes };
  })();
  inflightLines.set(id, pending);
  pending.finally(() => {
    if (inflightLines.get(id) === pending) inflightLines.delete(id);
  }).catch(() => undefined);
  return pending;
}
