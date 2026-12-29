import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as k from "./kit/iso-kit.mjs";
import { kitScript } from "./inline-kit.mjs";
import {
  CAPTION_EMPTY_HINT,
  DEMO_SCENE1_BEAT_MS,
  DEMO_TAKE_MS,
  OUTPUT_ASPECT,
  OUTPUT_HEIGHT,
  OUTPUT_WIDTH,
  OVERLAY_SAFE_BOTTOM_FRAC,
  OVERLAY_SAFE_TOP_FRAC,
  PRESET_SCENE_COUNT,
  PRESET_SCENE_MS,
  RENDER_FPS,
  readoutLine,
} from "./model.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const theme = process.argv.includes("--light") ? "light" : "dark";

const WIDTH = 620;
const HEIGHT = 400;

const PLATE = { x: -200, y: -72, w: 400, d: 144, r: 10 };
const PLATE_H = 12;
const FOOT_H = 5;

const FEED_TRAY = { x: -188, y: -18, w: 52, d: 36, r: 2 };
const RACK = { x: -188, y: 28, w: 52, d: 14, r: 1.5 };
const RAIL_BED = { x: -118, y: -28, w: 118, d: 52, r: 2 };
const SLOT_W = 20;
const SLOT_GAP = 2;
const GATE = { x: 12, y: -34, w: 34, d: 56, r: 2 };
const GATE_H = 62;
const VOICE = { x: 62, y: -10, w: 48, d: 44, r: 2 };
const PLATEN = { x: 128, y: -24, w: 56, d: 48, r: 2 };
const CARD_W = 18;
const CARD_D = 32;
const CARD_H = 0.8;

const P = k.fitProjection(
  [
    ...k.boxCorners(PLATE, -PLATE_H - FOOT_H, 0),
    [-188, -18, 28],
    [188, 44, 34],
    [GATE.x, GATE.y, GATE_H],
    [PLATEN.x + PLATEN.w, PLATEN.y, 42],
  ],
  WIDTH,
  HEIGHT,
  { pad: 28, azimuth: 48 },
);

const at = (point) => k.iso(point, P);
const S = (paths, style) => k.solidSvg(paths, style);
const L = (d, style) => k.lineSvg(d, style);
const D = (points, style) => k.dotsSvg(points, style);
const W = (from, to, style) => k.wireSvg(from, to, style);
const byDepth = (pts) => [...pts].sort((a, b) => k.depthOf([a[0], a[1], 0], P) - k.depthOf([b[0], b[1], 0], P));

function basePlate() {
  const out = [`<path class="iso-halo" d="${k.haloOf(PLATE, -PLATE_H - FOOT_H, PLATE_H, P)}"/>`];
  for (const [x, y] of byDepth(k.corners(PLATE, 24))) {
    out.push(S(k.cylinder(x, y, 7.2, -PLATE_H - FOOT_H, 1.6, P, 28), { tone: "lo" }));
    out.push(S(k.cylinder(x, y, 5.6, -PLATE_H - FOOT_H + 1.6, FOOT_H - 1.6, P, 28), { tone: "mid" }));
  }
  out.push(S(k.slabOf(PLATE, -PLATE_H, PLATE_H, P, 8, 1.8), { tone: "mid" }));
  out.push(L(k.planOutline(k.insetPlan(PLATE, 6), 0, P), { tone: "lo" }));
  const screws = k.corners(PLATE, 11);
  out.push(L(screws.map(([x, y]) => k.ring(x, y, 2.2, 0, P, 16)).join(""), { tone: "lo" }));
  out.push(D(screws.map(([x, y]) => at([x, y, 0])), { size: 0.5 }));
  const strip = { x: -188, y: PLATE.y + PLATE.d - 14, w: 320, d: 7, r: 1 };
  out.push(S(k.slabOf(strip, 0, 0.6, P, 3), { tone: "lo", crease: "none" }));
  const ticks = k.topTicks(strip.x + 4, strip.x + strip.w - 4, 5, 5, strip.y + 0.8, 0.6, [2, 3.4], P);
  out.push(L(ticks.minor, { tone: "lo" }), L(ticks.major, { tone: "mid" }));
  const label = { x: 136, y: 54, w: 58, d: 12, r: 1.2 };
  out.push(S(k.slabOf(label, 0, 0.8, P, 3), { tone: "lo" }));
  out.push(L(k.planOutline(k.insetPlan(label, 1.4), 0.8, P, 3), { tone: "faint" }));
  out.push(
    L(
      [
        k.lineOnTop([label.x + 6, label.y + 4], [label.x + 38, label.y + 4], 0.8, P),
        k.lineOnTop([label.x + 6, label.y + 7], [label.x + 32, label.y + 7], 0.8, P),
        k.lineOnTop([label.x + 6, label.y + 10], [label.x + 26, label.y + 10], 0.8, P),
      ].join(""),
      { tone: "lo", free: true },
    ),
  );
  out.push(D([at([label.x + 4, label.y + 6, 0.8]), at([label.x + label.w - 4, label.y + 6, 0.8])], { size: 0.45 }));
  return out.join("");
}

function feedStation() {
  const out = [];
  out.push(S(k.slabOf(FEED_TRAY, 2, 5, P, 4, 0.5), { tone: "mid" }));
  out.push(S(k.slabOf({ x: FEED_TRAY.x, y: FEED_TRAY.y, w: 4, d: FEED_TRAY.d, r: 1 }, 7, 8, P, 2), { tone: "mid" }));
  out.push(S(k.slabOf({ x: FEED_TRAY.x + FEED_TRAY.w - 4, y: FEED_TRAY.y, w: 4, d: FEED_TRAY.d, r: 1 }, 7, 8, P, 2), { tone: "mid" }));
  out.push(S(k.slabOf({ x: FEED_TRAY.x + 4, y: FEED_TRAY.y, w: FEED_TRAY.w - 8, d: 3, r: 0.8 }, 7, 1.2, P, 2), { tone: "lo" }));
  out.push(S(k.slabOf(RACK, 7, 4, P, 3), { tone: "mid" }));
  for (let i = 0; i < 4; i++) {
    const x = RACK.x + 6 + i * 11;
    out.push(S(k.cylinder(x, RACK.y + RACK.d / 2, 1.8, 11, 6, P, 16), { tone: "mid", crease: "none" }));
    out.push(S(k.slabOf({ x: x - 2.2, y: RACK.y + 2, w: 4.4, d: 8, r: 0.6 }, 17, 1.2, P, 2), { tone: "hi" }));
  }
  const crank = [FEED_TRAY.x + FEED_TRAY.w + 10, FEED_TRAY.y + 8];
  out.push(S(k.cylinder(crank[0], crank[1], 5, 8, 4, P, 28), { tone: "mid" }));
  out.push(L(k.knurl(crank[0], crank[1], 5, 8, 12, 32, P), { tone: "lo" }));
  out.push(S(k.slabOf({ x: crank[0] - 1.5, y: crank[1] + 4.5, w: 3, d: 14, r: 1 }, 10, 2.4, P, 2), { tone: "hi" }));
  out.push(D([at([crank[0], crank[1], 12])], { size: 0.5 }));
  return { html: out.join(""), crank };
}

function photoStack() {
  const photos = [];
  const out = [];
  for (let i = 0; i < 3; i++) {
    const plan = { x: FEED_TRAY.x + 8 + i * 2, y: FEED_TRAY.y + 6 + i * 1.2, w: 28, d: 22, r: 1 };
    photos.push(plan);
    out.push(S(k.slabOf(plan, 8.2 + i * 0.5, 1.4, P, 3, 0.4), { tone: "hi", crease: "lo" }));
    out.push(L(k.planOutline(k.insetPlan(plan, 2), 9.6 + i * 0.5, P, 3), { tone: "faint" }));
  }
  return { html: out.join(""), photos };
}

function storyboardRail() {
  const out = [];
  out.push(S(k.slabOf(RAIL_BED, 3, 6, P, 4, 0.5), { tone: "mid" }));
  for (const y of [RAIL_BED.y + 6, RAIL_BED.y + RAIL_BED.d - 9]) {
    out.push(S(k.slabOf({ x: RAIL_BED.x + 4, y, w: RAIL_BED.w - 8, d: 3, r: 0.8 }, 9, 2.5, P, 2), { tone: "mid" }));
  }
  const slotX0 = RAIL_BED.x + 8;
  for (let i = 0; i < PRESET_SCENE_COUNT; i++) {
    const x = slotX0 + i * (SLOT_W + SLOT_GAP);
    out.push(S(k.slabOf({ x, y: RAIL_BED.y + 10, w: SLOT_W, d: 28, r: 1 }, 11, 3, P, 3), { tone: "lo" }));
    if (i > 0) {
      out.push(S(k.slabOf({ x: x - SLOT_GAP / 2 - 0.6, y: RAIL_BED.y + 9, w: 1.2, d: 30, r: 0.3 }, 11, 5, P, 2), { tone: "mid" }));
    }
    out.push(
      `<g class="slot-led slot-${i}">${D([at([x + SLOT_W / 2, RAIL_BED.y + 26, 14])], { size: 0.55, tone: "mid", pulse: true })}</g>`,
    );
  }
  const die = { x: RAIL_BED.x + RAIL_BED.w - 22, y: RAIL_BED.y + 32, w: 18, d: 12, r: 1.5 };
  out.push(S(k.slabOf(die, 11, 8, P, 3, 0.5), { tone: "mid" }));
  out.push(S(k.cylinder(die.x + 9, die.y + 6, 4.5, 19, 5, P, 24), { tone: "mid" }));
  out.push(L(k.knurl(die.x + 9, die.y + 6, 4.5, 19, 24, 22, P), { tone: "lo" }));
  out.push(
    k.faceTextSvg(k.topMatrix([die.x + 9, die.y + 3], 19, P, "x"), "CAP", {
      size: 4.2,
      tone: "lo",
      anchor: "middle",
    }),
  );
  return { html: out.join(""), slotX0, die };
}

function cameraGate() {
  const out = [];
  const framePlan = GATE;
  out.push(S(k.slabOf(framePlan, 0, 8, P, 4, 0.6), { tone: "mid" }));
  out.push(S(k.slabOf(k.insetPlan(framePlan, 3), 8, GATE_H - 8, P, 4, 0.5), { tone: "mid" }));
  const recess = { x: GATE.x + 7, y: GATE.y + 8, w: 20, d: 36, r: 1 };
  out.push(S(k.slabOf(recess, 10, 1.2, P, 3), { tone: "lo" }));
  const screen = k.sideMatrix([GATE.x, GATE.y + GATE.d / 2], 12, P, "left");
  const safeTop = Math.round(OUTPUT_HEIGHT * 0.15);
  const safeBot = Math.round(OUTPUT_HEIGHT * 0.2);
  const hint = CAPTION_EMPTY_HINT;
  out.push(
    `<g transform="${screen}" class="gate-screen" data-part="screen">
      <rect x="8" y="6" width="20" height="36" fill="var(--anatomy-lo)" opacity="0.35"/>
      <line x1="8" y1="11.4" x2="28" y2="11.4" class="iso-line" data-tone="faint" data-free="both"/>
      <line x1="8" y1="34.6" x2="28" y2="34.6" class="iso-line" data-tone="faint" data-free="both"/>
      <text x="18" y="22" text-anchor="middle" class="iso-face" data-tone="lo" font-size="2.8" data-part="caption-hint">${hint}</text>
    </g>`,
  );
  out.push(
    k.faceTextSvg(k.topMatrix([GATE.x + GATE.w / 2, GATE.y + 4], GATE_H - 2, P, "x"), OUTPUT_ASPECT, {
      size: 3.6,
      tone: "mid",
      anchor: "middle",
    }),
  );
  const blade = { x: GATE.x - 2, y: GATE.y + 4, w: 3, d: GATE.d - 8, r: 0.6 };
  out.push(`<g data-part="blade">${S(k.slabOf(blade, 14, 10, P, 2), { tone: "hi" })}</g>`);
  out.push(S(k.slabOf({ x: GATE.x + GATE.w - 6, y: GATE.y + 18, w: 5, d: 10, r: 1 }, 6, 12, P, 3), { tone: "mid" }));
  out.push(S(k.cylinder(GATE.x + GATE.w - 3.5, GATE.y + 23, 3, 18, 8, P, 20), { tone: "mid" }));
  out.push(L(k.knurl(GATE.x + GATE.w - 3.5, GATE.y + 23, 3, 18, 26, 18, P), { tone: "lo" }));
  return out.join("");
}

function voiceBench() {
  const out = [];
  out.push(S(k.slabOf(VOICE, 4, 6, P, 4, 0.5), { tone: "mid" }));
  const horn = [VOICE.x + 14, VOICE.y + 10];
  out.push(S(k.cylinder(horn[0], horn[1], 3.2, 10, 10, P, 28), { tone: "mid" }));
  out.push(S(k.cylinder(horn[0] + 8, horn[1], 6.5, 14, 6, P, 36), { tone: "hi" }));
  out.push(L(k.sideArc(horn[0] + 8, horn[1], 6.5, 20, P, 24), { tone: "faint" }));
  const reel = [VOICE.x + 34, VOICE.y + 30];
  out.push(`<g data-part="tape-reel">`);
  out.push(S(k.cylinder(reel[0], reel[1], 9, 12, 3, P, 40), { tone: "mid" }));
  out.push(S(k.cylinder(reel[0], reel[1], 3.5, 15, 2, P, 24), { tone: "hi" }));
  out.push(L(k.ring(reel[0], reel[1], 7.5, 15, P, 32), { tone: "lo" }));
  out.push(`</g>`);
  out.push(S(k.slabOf({ x: VOICE.x + 6, y: VOICE.y + VOICE.d - 4, w: 36, d: 3, r: 0.6 }, 10, 2, P, 2), { tone: "lo" }));
  return { html: out.join(""), horn, reel };
}

function renderPlaten() {
  const out = [];
  out.push(S(k.slabOf(PLATEN, 2, 8, P, 4, 0.6), { tone: "mid" }));
  out.push(S(k.cylinder(PLATEN.x + 18, PLATEN.y + 12, 4, 10, 18, P, 28), { tone: "mid", crease: "none" }));
  out.push(S(k.cylinder(PLATEN.x + 18, PLATEN.y + 12, 2.6, 28, 4, P, 20), { tone: "mid" }));
  const ram = { x: PLATEN.x + 10, y: PLATEN.y + 6, w: 16, d: 28, r: 1.5 };
  out.push(`<g data-part="ram">${S(k.slabOf(ram, 32, 6, P, 3, 0.5), { tone: "mid" })}</g>`);
  const cardX = PLATEN.x + PLATEN.w - CARD_D - 6;
  const cardY = PLATEN.y + 8;
  const cardPlan = { x: cardX, y: cardY, w: CARD_D, d: CARD_W, r: 0.4 };
  out.push(
    `<g data-part="out-card" style="opacity:0">
      ${S(k.slabOf(cardPlan, 12, CARD_H, P, 2), { tone: "hi", lit: true })}
      ${L(k.planOutline(k.insetPlan({ x: cardX + 2, y: cardY + 1, w: CARD_D - 4, d: CARD_W - 2, r: 0.3 }, 0.5), 12 + CARD_H, P, 2), { tone: "faint" })}
    </g>`,
  );
  out.push(
    k.faceTextSvg(k.topMatrix([PLATEN.x + PLATEN.w / 2, PLATEN.y + PLATEN.d - 6], 9, P, "x"), "1080x1920", {
      size: 4,
      tone: "lo",
      anchor: "middle",
    }),
  );
  return out.join("");
}

function makeButton() {
  const plan = { x: -58, y: -58, w: 44, d: 14, r: 2 };
  const out = [];
  out.push(S(k.slabOf(plan, 14, 3, P, 3, 0.4), { tone: "hi" }));
  out.push(
    k.faceTextSvg(k.topMatrix([plan.x + plan.w / 2, plan.y + plan.d / 2 + 1], 17, P, "x"), "MAKE REEL", {
      size: 3.2,
      tone: "mid",
      anchor: "middle",
    }),
  );
  return `<g class="make-btn" data-part="make-btn" role="button" tabindex="-1" style="cursor:pointer">${out.join("")}</g>`;
}

const feed = feedStation();
const photos = photoStack();
const rail = storyboardRail();
const voice = voiceBench();

const pusherStart = FEED_TRAY.x + 40;
const pusherEnd = rail.slotX0 + SLOT_W / 2;

const svg = k.figureSvg({
  width: WIDTH,
  height: HEIGHT,
  label:
    "A reel works bench that runs the F-Motion pipeline: stills and clips feed a five-slot storyboard rail, a nine-sixteen camera gate previews the same overlay plan the worker exports, a voice horn plays one narration take inside the scene beat, and a render platen issues a ten-eighty by nineteen-twenty card at thirty frames per second.",
  body: [
    basePlate(),
    feed.html,
    `<g data-part="photos">${photos.html}</g>`,
    rail.html,
    `<g data-part="pusher">${S(k.slabOf({ x: pusherStart - 6, y: RAIL_BED.y + 18, w: 10, d: 14, r: 1 }, 14, 4, P, 2), { tone: "hi", lit: true })}</g>`,
    cameraGate(),
    voice.html,
    renderPlaten(),
    makeButton(),
    W(at([voice.horn[0] + 10, voice.horn[1], 18]), at([GATE.x + 4, GATE.y + GATE.d / 2, 16]), { tone: "lo", dotted: true }),
  ],
});

const live = `
import { readoutLine, zoomAtProgress, DEMO_TAKE_MS, DEMO_SCENE1_BEAT_MS, PRESET_SCENE_COUNT, CAPTION_EMPTY_HINT } from "./model.mjs";
const P = ${JSON.stringify(P)};
const pusherStart = ${pusherStart};
const pusherEnd = ${pusherEnd};
const stage = document.querySelector(".iso-stage");
const svg = stage.querySelector("svg");
const photos = svg.querySelector('[data-part="photos"]');
const pusher = svg.querySelector('[data-part="pusher"]');
const blade = svg.querySelector('[data-part="blade"]');
const tapeReel = svg.querySelector('[data-part="tape-reel"]');
const ram = svg.querySelector('[data-part="ram"]');
const outCard = svg.querySelector('[data-part="out-card"]');
const makeBtn = svg.querySelector('[data-part="make-btn"]');
const readout = document.querySelector("[data-readout]");
const liveRegion = document.querySelector("[data-live]");
const still = matchMedia("(prefers-reduced-motion: reduce)");
let phase = "idle", seq = 0, seqClock = 0, sceneLit = 0, takeProgress = 0, strength = "gentle";
let frame = 0, last = 0, visible = false, touring = !still.matches, tourClock = 0, idleTimer = 0, running = false;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const follow = (cur, tgt, dt, tau, calm) => (calm || tau <= 0 ? tgt : cur + (tgt - cur) * (1 - Math.exp(-dt / tau)));

function setSlots(n) {
  for (let i = 0; i < ${PRESET_SCENE_COUNT}; i++) {
    const g = svg.querySelector(".slot-" + i);
    if (g) g.style.opacity = i < n ? "1" : "0.25";
  }
}

function draw() {
  const st = { phase, sceneLit, takeMs: DEMO_TAKE_MS, takeProgress, strength, zoom: zoomAtProgress(strength, takeProgress), cardOut: phase === "done" };
  const text = readoutLine(st);
  if (readout.textContent !== text) readout.textContent = text;
  stage.setAttribute("aria-valuetext", text);
}

function applySeq(t) {
  if (phase === "idle" && !running) {
    photos.setAttribute("transform", translateAlong(P, [0, 0, 0]));
    pusher.setAttribute("transform", translateAlong(P, [0, 0, 0]));
    setSlots(0);
    blade.setAttribute("transform", translateAlong(P, [0, 0, 0]));
    tapeReel.setAttribute("transform", "");
    ram.setAttribute("transform", translateAlong(P, [0, 0, 0]));
    outCard.style.opacity = "0";
    return;
  }
  const local = t - seqClock;
  if (phase === "feed") {
    const u = clamp(local / 2.4, 0, 1);
    const x = pusherStart + (pusherEnd - pusherStart) * u;
    photos.setAttribute("transform", translateAlong(P, [u * 42, 0, 0]));
    pusher.setAttribute("transform", translateAlong(P, [x - pusherStart, 0, 0]));
    sceneLit = Math.min(${PRESET_SCENE_COUNT}, 1 + Math.floor(u * ${PRESET_SCENE_COUNT}));
    setSlots(sceneLit);
  } else if (phase === "voice") {
    takeProgress = clamp(local / (DEMO_TAKE_MS / 1000), 0, 1);
    tapeReel.setAttribute("transform", "rotate(" + (takeProgress * 540).toFixed(1) + " " + ${JSON.stringify(at([voice.reel[0], voice.reel[1], 14]))} + ")");
    setSlots(1);
  } else if (phase === "gate") {
    const u = clamp(local / 1.6, 0, 1);
    blade.setAttribute("transform", translateAlong(P, [0, 0, u * 8]));
    takeProgress = u;
  } else if (phase === "render") {
    const u = clamp(local / 1.8, 0, 1);
    ram.setAttribute("transform", translateAlong(P, [0, 0, -u * 14]));
    if (u > 0.65) outCard.style.opacity = String((u - 0.65) / 0.35);
  } else if (phase === "done") {
    outCard.style.opacity = "1";
    setSlots(${PRESET_SCENE_COUNT});
  }
  draw();
}

function nextPhase() {
  const order = ["feed", "voice", "gate", "render", "done", "idle"];
  const i = order.indexOf(phase);
  phase = order[Math.min(order.length - 1, i + 1)] || "idle";
  seqClock = seq;
  if (phase === "idle") { running = false; if (liveRegion) liveRegion.textContent = "idle"; return; }
  if (liveRegion) liveRegion.textContent = phase;
}

function tick(now) {
  const dt = last ? Math.min((now - last) / 1000, 1 / 30) : 1 / 60;
  last = now;
  const calm = still.matches;
  seq += dt;
  if (touring && !running && !calm) {
    tourClock += dt;
    if (tourClock > 1.6 && tourClock < 9) {
      if (!running) { running = true; phase = "feed"; seqClock = seq; if (liveRegion) liveRegion.textContent = "tour"; }
    }
    if (tourClock > 9) { tourClock = 0; running = false; phase = "idle"; }
  }
  if (running) {
    applySeq(seq);
    const durations = { feed: 2.4, voice: DEMO_TAKE_MS / 1000 + 0.3, gate: 1.6, render: 1.8, done: 1.2, idle: 0 };
    if (seq - seqClock > (durations[phase] || 0)) nextPhase();
  } else {
    applySeq(seq);
  }
  const busy = running || touring;
  frame = visible && busy ? requestAnimationFrame(tick) : 0;
}
const run = () => { if (!frame && visible) { last = 0; frame = requestAnimationFrame(tick); } };

function startReel() {
  touring = false;
  running = true;
  phase = "feed";
  seqClock = seq;
  takeProgress = 0;
  sceneLit = 0;
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => { touring = !still.matches; tourClock = 0; run(); }, 3600);
  if (liveRegion) liveRegion.textContent = "make reel";
  run();
}

makeBtn.addEventListener("click", (e) => { e.stopPropagation(); startReel(); });
stage.addEventListener("keydown", (e) => {
  if (e.key === " " || e.key === "Enter") { e.preventDefault(); startReel(); }
  if (e.key === "Escape") { running = false; touring = false; phase = "idle"; run(); }
});
new IntersectionObserver((entries) => { visible = entries[entries.length - 1].isIntersecting; if (visible) run(); }, { rootMargin: "120px 0px" }).observe(stage);
if (still.matches) touring = false;
draw();
`;

// ponytail: live block duplicates readout import path for inline script; kitScript inlines kit only
const modelInline = readModelForInline();

function readModelForInline() {
  return `
const OUTPUT_WIDTH = ${OUTPUT_WIDTH};
const OUTPUT_HEIGHT = ${OUTPUT_HEIGHT};
const RENDER_FPS = ${RENDER_FPS};
const PRESET_SCENE_COUNT = ${PRESET_SCENE_COUNT};
const PRESET_SCENE_MS = ${PRESET_SCENE_MS};
const DEMO_TAKE_MS = ${DEMO_TAKE_MS};
const DEMO_SCENE1_BEAT_MS = ${DEMO_SCENE1_BEAT_MS};
const CAPTION_EMPTY_HINT = ${JSON.stringify(CAPTION_EMPTY_HINT)};
const MOTION_GENTLE = { zoomStart: 1, zoomEnd: 1.06 };
function zoomAtProgress(strength, progress) {
  const t = strength === "strong" ? { zoomStart: 1, zoomEnd: 1.3 } : strength === "none" ? { zoomStart: 1, zoomEnd: 1 } : MOTION_GENTLE;
  const ease = progress * progress * (3 - 2 * progress);
  return t.zoomStart + (t.zoomEnd - t.zoomStart) * ease;
}
function readoutLine(state) {
  const { phase, sceneLit = 0, takeMs = DEMO_TAKE_MS, takeProgress = 0, strength = "gentle", zoom = 1, cardOut = false } = state;
  const safeTop = Math.round(OUTPUT_HEIGHT * 0.15);
  const safeBottom = Math.round(OUTPUT_HEIGHT * 0.2);
  const beat = (PRESET_SCENE_MS / 1000).toFixed(1);
  if (phase === "idle") return OUTPUT_WIDTH + "x" + OUTPUT_HEIGHT + " · " + RENDER_FPS + " fps · " + PRESET_SCENE_COUNT + " scenes x " + beat + " s";
  if (phase === "feed") return "stills onto rail · slot " + (sceneLit || 1) + " of " + PRESET_SCENE_COUNT;
  if (phase === "voice") {
    const inside = takeMs + 120 <= DEMO_SCENE1_BEAT_MS ? "inside beat" : "grew past beat";
    return "scene 1 take " + (takeProgress * takeMs).toFixed(0) + " ms · " + inside + " · pad 120 ms";
  }
  if (phase === "gate") return "9:16 gate · zoom " + zoom.toFixed(2) + " (" + strength + ") · safe " + safeTop + "/" + safeBottom + " px";
  if (phase === "render") return "ffmpeg + libass · same plan as preview";
  if (phase === "done" || cardOut) return "card " + OUTPUT_WIDTH + "x" + OUTPUT_HEIGHT + " · 30s reel · gentle 1.00-1.06";
  return OUTPUT_WIDTH + "x" + OUTPUT_HEIGHT + " · " + RENDER_FPS + " fps";
}
`;
}

const liveFixed = live
  .replace(/import \{[^}]+\} from "\.\/model\.mjs";/, modelInline)
  .replace(/readoutLine,/g, "")
  .replace(/zoomAtProgress,/g, "")
  .replace(/DEMO_TAKE_MS,/g, "")
  .replace(/DEMO_SCENE1_BEAT_MS,/g, "")
  .replace(/PRESET_SCENE_COUNT,/g, "")
  .replace(/CAPTION_EMPTY_HINT } from "\.\/model\.mjs";/, "");

const body = k.plateHtml({
  fig: "Fig 1",
  title: "Reel works line",
  hint: "Space or Make reel runs one cycle",
  readout: readoutLine({ phase: "idle" }),
  keys: [
    { mark: "lit", label: "Pusher and out card: the cut the pipeline ships" },
    { mark: "raised", label: "Five storyboard slots (6.0 s beat each on a 30 s reel)" },
    { mark: "flat", label: `Empty caption shows "${CAPTION_EMPTY_HINT}" only` },
  ],
  caption: `A bench machine whose crank feeds stills onto a five-slot storyboard rail, stamps captions through a die, previews a ${OUTPUT_ASPECT} frame with captions in the safe band (top ${Math.round(OVERLAY_SAFE_TOP_FRAC * 100)}%, bottom ${Math.round(OVERLAY_SAFE_BOTTOM_FRAC * 100)}% clear), plays a voice take inside scene one's ${PRESET_SCENE_MS / 1000}s beat, and prints the same ${OUTPUT_WIDTH}x${OUTPUT_HEIGHT} plan the FFmpeg worker renders with libass. Scenes can also be explainer cards (title, code, terminal, bullets, CTA) with no media.`,
  body: `<div class="iso-stage" tabindex="0" role="button" aria-label="Reel works line: Space or Enter runs Make reel">${svg}</div><span class="iso-live" data-live="" aria-live="polite" aria-atomic="true" style="position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0"></span>`,
});

const outName = theme === "light" ? "fmotion-pipeline-light.html" : "fmotion-pipeline.html";
writeFileSync(
  join(HERE, outName),
  k.pageHtml({ title: "F-Motion pipeline", theme, body, script: kitScript() + liveFixed, width: 680 }),
);
console.log("wrote", outName);