import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  V2_PRESETS,
  applyCaptionSet,
  applyReelStylePreset,
  classicFlowFromSearch,
  createFlowV2FromSearch,
  generateCaptionSets,
  isCreateFlowV2Enabled,
  mapV2Motion,
  presetArchitectureDuration,
  purposeWithPreset,
  readCreateFlowV2Preference,
  v2NarrationCostNote,
  writeCreateFlowV2Preference
} from "../src/create-flow-v2-flag.ts";
import { buildStoryboardDraft } from "@f-engine/reel-engine";
import { pickFilesFromFileInput } from "../src/create-flow-v2-input.ts";

describe("create flow v2 flag and helpers", () => {
  it("defaults to the second flow unless classic is forced", () => {
    assert.equal(createFlowV2FromSearch("?flow=v2"), true);
    assert.equal(createFlowV2FromSearch("?flow=v1"), false);
    assert.equal(classicFlowFromSearch("?flow=v1"), true);
    assert.equal(classicFlowFromSearch("flow=v1"), true);
    assert.equal(classicFlowFromSearch("?other=1"), false);
    assert.equal(classicFlowFromSearch(""), false);
    const store = new Map();
    const storage = {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => { store.set(key, String(value)); },
      removeItem: (key) => { store.delete(key); }
    };
    assert.equal(isCreateFlowV2Enabled({ search: "", storage }), true);
    assert.equal(readCreateFlowV2Preference(storage), true);
    writeCreateFlowV2Preference(false, storage);
    assert.equal(store.get("fengine-create-flow-v2"), "0");
    assert.equal(isCreateFlowV2Enabled({ search: "", storage }), false);
    assert.equal(readCreateFlowV2Preference(storage), false);
    writeCreateFlowV2Preference(true, storage);
    assert.equal(store.has("fengine-create-flow-v2"), false);
    assert.equal(isCreateFlowV2Enabled({ search: "", storage }), true);
    store.set("fengine-create-flow-v2", "1");
    assert.equal(isCreateFlowV2Enabled({ search: "", storage }), true);
    assert.equal(isCreateFlowV2Enabled({ search: "?flow=v1", storage }), false);
    assert.equal(isCreateFlowV2Enabled({ search: "?flow=v2", storage }), true);
    const throwing = {
      getItem() { throw new Error("blocked"); },
      setItem() { throw new Error("blocked"); },
      removeItem() { throw new Error("blocked"); }
    };
    assert.equal(isCreateFlowV2Enabled({ search: "", storage: throwing }), true);
  });

  it("preset chips set scene count and duration", () => {
    const warm = V2_PRESETS.find((item) => item.id === "warm15");
    const quick = V2_PRESETS.find((item) => item.id === "quick9");
    assert.ok(warm);
    assert.ok(quick);
    assert.equal(warm.sceneCount, 5);
    assert.equal(warm.durationSec, 30);
    assert.equal(quick.sceneCount, 3);
    assert.equal(quick.durationSec, 15);
  });

  it("preset labels match presetArchitectureDuration", () => {
    for (const preset of V2_PRESETS) {
      assert.equal(preset.durationSec, presetArchitectureDuration(preset));
    }
    const warm = V2_PRESETS.find((item) => item.id === "warm15");
    const quick = V2_PRESETS.find((item) => item.id === "quick9");
    const last = V2_PRESETS.find((item) => item.id === "last");
    assert.ok(warm);
    assert.ok(quick);
    assert.ok(last);
    assert.equal(warm.label, `5 scenes / ${presetArchitectureDuration(warm)}s / warm`);
    assert.equal(warm.label, "5 scenes / 30s / warm");
    assert.equal(quick.label, `3 scenes / ${presetArchitectureDuration(quick)}s / quick`);
    assert.equal(quick.label, "3 scenes / 15s / quick");
    // The per scene seconds follow from the architecture total over the scene count.
    assert.equal(warm.durationSec / warm.sceneCount, 6);
    assert.equal(quick.durationSec / quick.sceneCount, 5);
    // "My last style" states no length, and its seconds still follow the architecture.
    assert.equal(last.label, "My last style");
    assert.equal(last.durationSec / last.sceneCount, 6);
  });

  it("maps Motion Auto / Gentle / Bold to existing motion values", () => {
    assert.deepEqual(mapV2Motion("auto"), { motion: "zoom", motion_strength: "gentle" });
    assert.deepEqual(mapV2Motion("gentle"), { motion: "zoom", motion_strength: "gentle" });
    assert.deepEqual(mapV2Motion("bold"), { motion: "zoom", motion_strength: "strong" });
  });

  it("reel style presets set mark once for the reel", () => {
    assert.deepEqual(applyReelStylePreset("clean"), {
      brand_mark: true,
      brand_mark_size: "compact"
    });
    assert.equal(applyReelStylePreset("editorial").brand_mark_size, "standard");
    assert.equal(applyReelStylePreset("bold").brand_mark_size, "standard");
  });

  it("caption set chips replace generated captions only", () => {
    const scenes = [
      { id: "a", caption: "looking closer" },
      { id: "b", caption: "Owner typed this" },
      { id: "c", caption: "a quiet pause" }
    ];
    const generated = ["looking closer", "a quiet pause", "share tonight"];
    const next = ["warm hello", "skip me", "soft close"];
    const applied = applyCaptionSet(scenes, next, generated);
    assert.equal(applied[0].caption, "warm hello");
    assert.equal(applied[1].caption, "Owner typed this");
    assert.equal(applied[2].caption, "soft close");
  });

  it("generateCaptionSets offers three role caption sets", () => {
    const sets = generateCaptionSets(5);
    assert.equal(sets.length, 3);
    assert.equal(sets[0].captions.length, 5);
    assert.doesNotMatch(sets[0].captions.join(" "), /:/);
  });

  it("purposeWithPreset keeps scene count without style or length filler captions", () => {
    const warm = V2_PRESETS.find((item) => item.id === "warm15");
    assert.ok(warm);
    const purpose = purposeWithPreset("Summer gallery opening", warm);
    assert.match(purpose, /5 scenes/);
    assert.doesNotMatch(purpose, /warm and calm/i);
    assert.doesNotMatch(purpose, /about \d+ seconds/i);
    assert.equal(presetArchitectureDuration(warm), 30);
    const scenes = buildStoryboardDraft(purpose, () => "scene-id", undefined, { ownMediaCount: 0 });
    const captions = scenes.map((scene) => scene.caption).join(" ");
    assert.doesNotMatch(captions, /warm and calm/i);
    assert.doesNotMatch(captions, /about 30 seconds/i);
  });

  it("v2 narration cost note counts preset scenes", () => {
    const quick = V2_PRESETS.find((item) => item.id === "quick9");
    assert.ok(quick);
    assert.match(v2NarrationCostNote(quick), /about 3 spoken lines/);
    assert.match(v2NarrationCostNote(quick), /FAL key/);
  });

  it("pickFilesFromFileInput keeps files when a live FileList is cleared", () => {
    const file = new File(["pixels"], "still.jpg", { type: "image/jpeg" });
    const backing = [file];
    const live = {
      get length() {
        return backing.length;
      },
      item(index) {
        return backing[index] ?? null;
      },
      [Symbol.iterator]() {
        return backing[Symbol.iterator]();
      }
    };
    const picked = pickFilesFromFileInput(live);
    backing.length = 0;
    assert.equal(live.length, 0);
    assert.equal(picked.length, 1);
    assert.equal(picked[0].name, "still.jpg");
  });
});
