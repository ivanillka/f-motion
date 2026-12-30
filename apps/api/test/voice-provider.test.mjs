import test from "node:test";
import assert from "node:assert/strict";
import { voiceProviderFromEnv, narrationSynthesizerForOwner } from "../dist/voice-provider.js";

test("voiceProviderFromEnv defaults to fal and rejects invalid kokoro without URL", () => {
  assert.deepEqual(voiceProviderFromEnv({}), { provider: "fal", kokoroUrl: undefined });
  assert.throws(
    () => voiceProviderFromEnv({ FENGINE_VOICE_PROVIDER: "openai" }),
    /must be fal or kokoro/
  );
  assert.throws(
    () => voiceProviderFromEnv({ FENGINE_VOICE_PROVIDER: "kokoro" }),
    /FENGINE_KOKORO_URL is required/
  );
  assert.deepEqual(
    voiceProviderFromEnv({
      FENGINE_VOICE_PROVIDER: "kokoro",
      FENGINE_KOKORO_URL: "http://kokoro:8880"
    }),
    { provider: "kokoro", kokoroUrl: "http://kokoro:8880" }
  );
});

test("narrationSynthesizerForOwner uses kokoro without falCredentials", async () => {
  const synth = await narrationSynthesizerForOwner({
    voiceProvider: "kokoro",
    kokoroUrl: "http://kokoro:8880",
    fetchImpl: async () => {
      throw new Error("not called in this test");
    }
  }, "owner-1");
  assert.equal(typeof synth, "function");
});

test("narrationSynthesizerForOwner stays off without falCredentials when provider is fal", async () => {
  const synth = await narrationSynthesizerForOwner({ voiceProvider: "fal" }, "owner-1");
  assert.equal(synth, undefined);
  const unset = await narrationSynthesizerForOwner({}, "owner-1");
  assert.equal(unset, undefined);
});