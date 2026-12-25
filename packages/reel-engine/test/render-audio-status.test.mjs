import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  intendedRenderAudioKinds,
  renderAudioStatusLabel
} from "../dist/render-audio-status.js";

describe("render audio status label", () => {
  it("reports silent when nothing is mixed or the output is inaudible", () => {
    const snapshot = {
      brief: {},
      scenes: [{ id: "a", audio_level: 1 }]
    };
    assert.deepEqual(intendedRenderAudioKinds(snapshot, () => false), []);
    assert.equal(renderAudioStatusLabel([], true), "silent");
    assert.equal(renderAudioStatusLabel(["music"], false), "silent");
  });

  it("names voice-over, music, and scene audio when intended and audible", () => {
    const snapshot = {
      brief: {
        voiceover: { media_id: "vo", offset_ms: 0, level: 1 },
        soundtrack: { kind: "stock", stock_id: "bed", bpm: 120, level: 0.5, offset_ms: 0 }
      },
      scenes: [{ id: "a", audio_level: 1, media_id: "clip" }]
    };
    const kinds = intendedRenderAudioKinds(snapshot, (scene) => scene.id === "a");
    assert.deepEqual(kinds, ["voice-over", "music", "scene audio"]);
    assert.equal(renderAudioStatusLabel(kinds, true), "voice-over, music, scene audio");
    assert.equal(renderAudioStatusLabel(["voice-over", "music"], true), "voice-over, music");
  });
});