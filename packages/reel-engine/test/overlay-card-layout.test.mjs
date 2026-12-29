import test from "node:test";
import assert from "node:assert/strict";
import {
  OVERLAY_PLAYRES_HEIGHT,
  OVERLAY_PLAYRES_WIDTH,
  layoutExplainerCard
} from "../dist/index.js";
import {
  OVERLAY_SAFE_BOTTOM_FRAC,
  OVERLAY_SAFE_TOP_FRAC
} from "../dist/overlay-caption-layout.js";

const portrait = { width: OVERLAY_PLAYRES_WIDTH, height: OVERLAY_PLAYRES_HEIGHT };
const landscape = { width: 1920, height: 1080 };
const bandTop = Math.round(OVERLAY_PLAYRES_HEIGHT * OVERLAY_SAFE_TOP_FRAC);
const bandBottom = OVERLAY_PLAYRES_HEIGHT - Math.round(OVERLAY_PLAYRES_HEIGHT * OVERLAY_SAFE_BOTTOM_FRAC);

const baseScene = {
  id: "s1",
  order: 0,
  caption: "",
  duration_ms: 4000,
  focal_x: 0.5,
  focal_y: 0.5,
  motion: "none",
  audio_level: 1,
  ducking: false
};

test("title card wraps inside the portrait safe band", () => {
  const laid = layoutExplainerCard({
    scene: {
      ...baseScene,
      kind: "title",
      card_heading: "Ship faster with explainer cards",
      card_body: "Edit text in the studio and export the same layout."
    },
    playResWidth: portrait.width,
    playResHeight: portrait.height
  });
  assert.ok(laid);
  assert.equal(laid.insideSafe, true);
  assert.ok(laid.runs[0].y >= bandTop);
  assert.ok(laid.runs.at(-1).y + laid.runs.at(-1).height <= bandBottom);
});

test("code and terminal cards stay inside the landscape frame", () => {
  for (const scene of [
    { ...baseScene, kind: "code", code_text: "npm test\nnpm run build" },
    { ...baseScene, kind: "terminal", terminal_command: "npm test", terminal_output: "ok\n2 passed" }
  ]) {
    const laid = layoutExplainerCard({
      scene,
      playResWidth: landscape.width,
      playResHeight: landscape.height
    });
    assert.ok(laid, scene.kind);
    assert.equal(laid.insideSafe, true);
  }
});

test("bullets and cta shrink when lists run long", () => {
  const bullets = layoutExplainerCard({
    scene: {
      ...baseScene,
      kind: "bullets",
      bullet_items: ["one", "two", "three", "four", "five"]
    },
    playResWidth: portrait.width,
    playResHeight: portrait.height
  });
  assert.ok(bullets);
  assert.equal(bullets.insideSafe, true);
  const cta = layoutExplainerCard({
    scene: {
      ...baseScene,
      kind: "cta",
      cta_line: "Start your reel",
      cta_small_print: "No card required"
    },
    playResWidth: portrait.width,
    playResHeight: portrait.height
  });
  assert.ok(cta);
  assert.equal(cta.insideSafe, true);
});