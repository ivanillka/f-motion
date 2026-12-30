import { FAL_SPEECH_POLL_TIMEOUT_MS, speakKokoroLine } from "@f-engine/fal-host";
import { FalCredentialMissingError, type FalCredentialService } from "./fal-credentials.js";
import { createKokoroSynthesizer, type SpokenSynthesizer } from "./spoken-narration.js";

export type VoiceProvider = "fal" | "kokoro";

export interface VoiceProviderConfig {
  provider: VoiceProvider;
  kokoroUrl?: string;
}

export function voiceProviderFromEnv(env: Record<string, string | undefined>): VoiceProviderConfig {
  const raw = env.FENGINE_VOICE_PROVIDER?.trim();
  if (raw === undefined || raw === "") {
    return { provider: "fal", kokoroUrl: env.FENGINE_KOKORO_URL?.trim() || undefined };
  }
  if (raw !== "fal" && raw !== "kokoro") {
    throw new Error("FENGINE_VOICE_PROVIDER must be fal or kokoro");
  }
  const provider = raw;
  const kokoroUrl = env.FENGINE_KOKORO_URL?.trim();
  if (provider === "kokoro" && !kokoroUrl) {
    throw new Error("FENGINE_KOKORO_URL is required when FENGINE_VOICE_PROVIDER=kokoro");
  }
  return { provider, kokoroUrl: kokoroUrl || undefined };
}

export interface NarrationSynthesizerDeps {
  spokenSynthesizer?: SpokenSynthesizer;
  voiceProvider?: VoiceProvider;
  kokoroUrl?: string;
  falCredentials?: FalCredentialService;
  fetchImpl?: typeof fetch;
  speechTimeoutMs?: number;
}

/** Picks FAL BYOK or self-hosted Kokoro from server options. Used by the API and tests. */
export async function narrationSynthesizerForOwner(
  deps: NarrationSynthesizerDeps,
  ownerId: string
): Promise<SpokenSynthesizer | undefined> {
  if (deps.spokenSynthesizer) return deps.spokenSynthesizer;
  const provider = deps.voiceProvider ?? "fal";
  const timeoutMs = deps.speechTimeoutMs ?? FAL_SPEECH_POLL_TIMEOUT_MS;
  const fetchImpl = deps.fetchImpl ?? fetch;
  if (provider === "kokoro") {
    const baseUrl = deps.kokoroUrl;
    if (!baseUrl) return undefined;
    return createKokoroSynthesizer(baseUrl, fetchImpl, timeoutMs);
  }
  if (!deps.falCredentials) return undefined;
  try {
    const credential = await deps.falCredentials.decryptForOwner(ownerId);
    return (request) => speakKokoroLine(credential.apiKey, request.text, fetchImpl, timeoutMs);
  } catch (error) {
    if (error instanceof FalCredentialMissingError) return undefined;
    throw error;
  }
}