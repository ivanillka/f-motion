import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  sceneLeftEmptyForDisplay,
  v2ExportDisabledHint,
  v2ExportHint,
  v2StoryboardStatus,
  v2VoiceNotReadyMessage,
  v2VoiceStatusHint
} from "../src/create-flow-v2-status.ts";
import {
  exportBlockingSceneOrders,
  sceneReadyForExport
} from "../src/picture-media.ts";

describe("v2 empty reel feedback", () => {
  it("reports an empty storyboard honestly before any media exists", () => {
    assert.equal(v2StoryboardStatus(0, 0), "Storyboard ready.");
    assert.match(v2StoryboardStatus(3, 0), /no media yet/);
    assert.match(v2StoryboardStatus(3, 0), /leave scenes empty on purpose/);
  });

  it("counts scenes that still need media without claiming the preview is ready", () => {
    assert.equal(
      v2StoryboardStatus(3, 2),
      "Storyboard ready. 1 scene still needs media. Fill it with a one-tap action, or leave it empty."
    );
    assert.equal(
      v2StoryboardStatus(3, 1),
      "Storyboard ready. 2 scenes still need media. Fill them with a one-tap action, or leave them empty."
    );
    assert.equal(v2StoryboardStatus(3, 3), "Preview ready. Every scene has media.");
  });

  it("describes voice preparing and failed narration for export and status", () => {
    assert.equal(v2VoiceStatusHint({ ready: true, lines: 1 }), undefined);
    assert.equal(v2VoiceStatusHint({ ready: false, reason: "preparing" }), "Voice is being prepared.");
    assert.equal(
      v2VoiceStatusHint({ ready: false, reason: "unsafe_output" }),
      "Narration is not ready (unsafe_output)."
    );
    assert.match(v2ExportHint([2], { ready: false, reason: "preparing" }), /^Scene 2/);
    assert.equal(v2ExportHint([], { ready: false, reason: "preparing" }), "Voice is being prepared.");
    assert.equal(
      v2VoiceNotReadyMessage({ ready: false, reason: "credential" }),
      "Narration is not ready (credential)."
    );
  });

  it("explains why Export stays off until each scene has media or a choice", () => {
    assert.equal(v2ExportDisabledHint([]), undefined);
    assert.match(v2ExportDisabledHint([2]), /^Scene 2 still needs media\./);
    assert.match(v2ExportDisabledHint([1, 3]), /^Scenes 1, 3 still need media\./);
    assert.match(v2ExportDisabledHint([1, 3]), /Leave it empty/);
  });

  it("keeps a persisted left empty choice only while the scene has no media", () => {
    assert.equal(sceneLeftEmptyForDisplay({ left_empty: true }), true);
    assert.equal(sceneLeftEmptyForDisplay({}), false);
    assert.equal(sceneLeftEmptyForDisplay({ left_empty: false }), false);
    assert.equal(sceneLeftEmptyForDisplay({ left_empty: true, media_id: "media-1" }), false);
  });

  it("treats card scenes and left_empty picture scenes as export-ready", () => {
    const readyPic = { id: "p1", state: "ready", detected: { type: "image/jpeg" } };
    const media = { pic: readyPic };
    assert.equal(sceneReadyForExport({ order: 0, kind: "title", card_heading: "Hi" }, media), true);
    assert.equal(sceneReadyForExport({ order: 0, left_empty: true }, media), true);
    assert.equal(sceneReadyForExport({ order: 0, media_id: "pic" }, media), true);
    assert.equal(sceneReadyForExport({ order: 0 }, media), false);
    assert.deepEqual(
      exportBlockingSceneOrders([
        { order: 0, kind: "bullets", bullet_items: ["One"] },
        { order: 1, left_empty: true },
        { order: 2, media_id: "pic" }
      ], media),
      []
    );
    assert.deepEqual(
      exportBlockingSceneOrders([{ order: 0 }, { order: 1, media_id: "pic" }], media),
      [1]
    );
  });
});
