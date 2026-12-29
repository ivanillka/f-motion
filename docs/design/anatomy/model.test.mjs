import assert from "node:assert/strict";
import {
  PRESET_SCENE_MS,
  PRESET_TOTAL_MS,
  PRESET_SCENE_COUNT,
  sceneDurationAfterTake,
  spokenSceneMsForTake,
  SPOKEN_TAKE_PAD_MS,
  zoomAtProgress,
} from "./model.mjs";

assert.equal(PRESET_TOTAL_MS / PRESET_SCENE_COUNT, PRESET_SCENE_MS);
assert.equal(PRESET_SCENE_MS, 6000);
assert.equal(spokenSceneMsForTake(2800), 2800 + SPOKEN_TAKE_PAD_MS);
assert.equal(sceneDurationAfterTake(6000, 2800), 6000);
assert.equal(sceneDurationAfterTake(6000, 7000), spokenSceneMsForTake(7000));
assert.ok(zoomAtProgress("gentle", 1) > 1 && zoomAtProgress("gentle", 1) <= 1.06);
assert.equal(zoomAtProgress("none", 0.5), 1);
console.log("model.test.mjs ok");