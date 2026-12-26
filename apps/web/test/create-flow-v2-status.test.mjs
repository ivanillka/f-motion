import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  sceneLeftEmptyForDisplay,
  v2ExportDisabledHint,
  v2StoryboardStatus
} from "../src/create-flow-v2-status.ts";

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
});
