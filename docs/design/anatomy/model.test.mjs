import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEMO_TAKE_MS,
  PRESET_SCENE_MS,
  PRESET_TOTAL_MS,
  PRESET_SCENE_COUNT,
  readoutLine,
  sceneDurationAfterTake,
  spokenSceneMsForTake,
  SPOKEN_TAKE_PAD_MS,
  zoomAtProgress,
} from "./model.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const builtHtml = readFileSync(join(HERE, "fmotion-pipeline.html"), "utf8");
assert.match(builtHtml, /takeMs: DEMO_TAKE_MS/);
assert.doesNotMatch(builtHtml, /takeMs:\s+takeProgress/);
assert.match(
  readoutLine({ phase: "voice", takeMs: DEMO_TAKE_MS, takeProgress: 1 }),
  new RegExp(`take ${DEMO_TAKE_MS} ms · inside beat · pad ${SPOKEN_TAKE_PAD_MS} ms`),
);

assert.equal(PRESET_TOTAL_MS / PRESET_SCENE_COUNT, PRESET_SCENE_MS);
assert.equal(PRESET_SCENE_MS, 6000);
assert.equal(spokenSceneMsForTake(2800), 2800 + SPOKEN_TAKE_PAD_MS);
assert.equal(sceneDurationAfterTake(6000, 2800), 6000);
assert.equal(sceneDurationAfterTake(6000, 7000), spokenSceneMsForTake(7000));
assert.ok(zoomAtProgress("gentle", 1) > 1 && zoomAtProgress("gentle", 1) <= 1.06);
assert.equal(zoomAtProgress("none", 0.5), 1);
console.log("model.test.mjs ok");