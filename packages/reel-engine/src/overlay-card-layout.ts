/**
 * Explainer card layout: title, code, terminal, bullets, and CTA scenes. The
 * worker ASS builder and the studio preview read this module so card type lands
 * in the same safe band at the same sizes in export and preview.
 */
import type { Scene, SceneKind } from "@f-engine/contracts";
import { sceneKindOf } from "@f-engine/contracts";
import {
  OVERLAY_GLYPH_ADVANCE,
  OVERLAY_MIN_SCALE,
  OVERLAY_PLAYRES_HEIGHT,
  OVERLAY_PLAYRES_WIDTH,
  chunkOverlayWord,
  fitOverlayText,
  overlayFit,
  overlaySafeWidth,
  overlaySideMargin,
  type OverlayTextFit
} from "./overlay-type.js";
import {
  OVERLAY_SAFE_BOTTOM_FRAC,
  OVERLAY_SAFE_TOP_FRAC
} from "./overlay-caption-layout.js";

/** Lavfi and card fills use the same neutral as an empty picture scene. */
export const CARD_SCENE_FILL = "#202027";

export type CardRunRole = "headline" | "body" | "mono" | "muted" | "chrome" | "bullet";

export interface CardTextRun {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fontSize: number;
  align: number;
  role: CardRunRole;
  /** Draw an opaque ASS box behind this run (terminal chrome, code panel). */
  boxed?: boolean;
  /** Secondary highlight colour for one code line. */
  highlight?: boolean;
}

export interface ExplainerCardLayout {
  kind: SceneKind;
  playRes: { width: number; height: number };
  runs: CardTextRun[];
  insideSafe: boolean;
  /** Optional caption below the card block, in PlayRes units. */
  caption?: {
    text: string;
    x: number;
    y: number;
    width: number;
    height: number;
    fontSize: number;
    align: number;
    fit: OverlayTextFit;
  };
}

export interface LayoutExplainerCardInput {
  scene: Scene;
  playResWidth?: number;
  playResHeight?: number;
}

function playResOf(width?: number, height?: number): { width: number; height: number } {
  const w = width ?? OVERLAY_PLAYRES_WIDTH;
  const h = height ?? OVERLAY_PLAYRES_HEIGHT;
  return w > h
    ? { width: w, height: h }
    : { width: OVERLAY_PLAYRES_WIDTH, height: OVERLAY_PLAYRES_HEIGHT };
}

function safeBand(height: number): { top: number; bottom: number } {
  return {
    top: Math.round(height * OVERLAY_SAFE_TOP_FRAC),
    bottom: height - Math.round(height * OVERLAY_SAFE_BOTTOM_FRAC)
  };
}

function textWidth(text: string, size: number, spacing: number): number {
  const chars = text.length;
  if (!chars) return 0;
  return chars * size * OVERLAY_GLYPH_ADVANCE + Math.max(0, chars - 1) * spacing;
}

function wrapLines(text: string, size: number, spacing: number, maxWidth: number, maxLines: number): string[] {
  const tokens = text.split(/\s+/u).filter(Boolean);
  if (!tokens.length) return [];
  const space = size * OVERLAY_GLYPH_ADVANCE + spacing;
  const lines: string[] = [];
  let line = "";
  let lineWidth = 0;
  for (const token of tokens) {
    const chunks = chunkOverlayWord(token, Math.max(8, Math.floor(maxWidth / (size * OVERLAY_GLYPH_ADVANCE))));
    for (const word of chunks) {
      const wordW = Math.min(maxWidth, textWidth(word, size, spacing));
      if (line && lineWidth + space + wordW > maxWidth) {
        lines.push(line);
        line = word;
        lineWidth = wordW;
        if (lines.length >= maxLines) return lines;
      } else {
        if (line) {
          line = `${line} ${word}`;
          lineWidth += space + wordW;
        } else {
          line = word;
          lineWidth = wordW;
        }
      }
    }
  }
  if (line && lines.length < maxLines) lines.push(line);
  return lines.slice(0, maxLines);
}

function splitLines(text: string, maxLines: number): string[] {
  const parts = text.replace(/\r\n/g, "\n").split("\n").map((line) => line.trimEnd()).filter((line, index, all) => line || index < all.length);
  return parts.slice(0, maxLines);
}

function lineBlockHeight(lines: number, size: number, leading: number): number {
  if (!lines) return 0;
  return lines * size * leading;
}

function fitMonoBlock(
  lines: string[],
  safeWidth: number,
  maxHeight: number,
  startSize: number,
  leading: number
): { size: number; fit: OverlayTextFit; height: number } {
  let size = startSize;
  let fit: OverlayTextFit = {};
  for (;;) {
    fit = fitOverlayText(lines, size, safeWidth);
    const height = lineBlockHeight(lines.length, fit.fontSize ?? size, leading);
    const ok = height <= maxHeight && !fit.chunk;
    if (ok || size <= OVERLAY_MIN_SCALE * startSize) {
      return { size: fit.fontSize ?? size, fit, height };
    }
    size = Math.max(OVERLAY_MIN_SCALE * startSize, size - 2);
  }
}

function centerBlockY(bandTop: number, bandBottom: number, blockHeight: number): number {
  return Math.round(bandTop + (bandBottom - bandTop - blockHeight) / 2);
}

function runBox(
  lines: string[],
  size: number,
  leading: number,
  safeWidth: number,
  x: number,
  y: number,
  role: CardRunRole,
  align = 8,
  extra: Partial<CardTextRun> = {}
): CardTextRun {
  const height = lineBlockHeight(lines.length, size, leading);
  const width = Math.min(safeWidth, Math.max(...lines.map((line) => textWidth(line, size, 0)), 0));
  return {
    text: lines.join("\\N"),
    x,
    y,
    width,
    height,
    fontSize: size,
    align,
    role,
    ...extra
  };
}

function layoutCaptionUnder(
  caption: string,
  playRes: { width: number; height: number },
  blockBottom: number
): ExplainerCardLayout["caption"] | undefined {
  const trimmed = caption.replace(/\s+/gu, " ").trim();
  if (!trimmed) return undefined;
  const safeWidth = overlaySafeWidth(playRes.width, "caption");
  const side = overlaySideMargin(playRes.width, "caption");
  const size = 22;
  const lines = wrapLines(trimmed, size, 0, safeWidth, 2);
  const height = lineBlockHeight(lines.length, size, 1.25);
  const bandBottom = playRes.height - Math.round(playRes.height * OVERLAY_SAFE_BOTTOM_FRAC);
  const y = Math.min(bandBottom - height, blockBottom + Math.round(playRes.height * 0.04));
  return {
    text: lines.join(" "),
    x: side,
    y,
    width: safeWidth,
    height,
    fontSize: size,
    align: 2,
    fit: overlayFit("caption", "caption", [trimmed], safeWidth)
  };
}

function insideBand(y: number, height: number, bandTop: number, bandBottom: number): boolean {
  return y >= bandTop && y + height <= bandBottom;
}

export function layoutExplainerCard(input: LayoutExplainerCardInput): ExplainerCardLayout | undefined {
  const kind = sceneKindOf(input.scene);
  if (kind === "picture") return undefined;
  const playRes = playResOf(input.playResWidth, input.playResHeight);
  const band = safeBand(playRes.height);
  const safeWidth = overlaySafeWidth(playRes.width, "title");
  const side = overlaySideMargin(playRes.width, "title");
  const runs: CardTextRun[] = [];
  const scene = input.scene;

  if (kind === "title") {
    const heading = scene.card_heading?.trim() ?? "";
    if (!heading) return undefined;
    const body = scene.card_body?.trim() ?? "";
    const headSize = 52;
    const headLines = wrapLines(heading, headSize, 0, safeWidth, 3);
    const headFit = overlayFit("title", "title", [heading], safeWidth);
    const headLineSize = headFit.fontSize ?? headSize;
    const headHeight = lineBlockHeight(headLines.length, headLineSize, 1.15);
    let blockHeight = headHeight;
    let bodyRun: CardTextRun | undefined;
    if (body) {
      const bodySize = 28;
      const bodyLines = wrapLines(body, bodySize, 0, safeWidth, 4);
      const bodyFit = overlayFit("caption", "caption", [body], safeWidth);
      const bodyLineSize = bodyFit.fontSize ?? bodySize;
      blockHeight += Math.round(headLineSize * 0.35) + lineBlockHeight(bodyLines.length, bodyLineSize, 1.3);
      const y = centerBlockY(band.top, band.bottom, blockHeight) + headHeight + Math.round(headLineSize * 0.35);
      bodyRun = runBox(bodyLines, bodyLineSize, 1.3, safeWidth, side, y, "body", 8);
    }
    const blockTop = centerBlockY(band.top, band.bottom, blockHeight);
    runs.push(runBox(headLines, headLineSize, 1.15, safeWidth, side, blockTop, "headline", 8));
    if (bodyRun) runs.push(bodyRun);
  } else if (kind === "code") {
    const source = scene.code_text?.trim() ?? "";
    if (!source) return undefined;
    const lines = splitLines(source, 18);
    const lang = scene.code_lang?.trim();
  const pad = 24;
  const innerWidth = safeWidth - pad * 2;
  const { size, height } = fitMonoBlock(lines, innerWidth, band.bottom - band.top - pad * 2, 24, 1.35);
  const panelHeight = height + pad * 2 + (lang ? size + 8 : 0);
  const panelY = centerBlockY(band.top, band.bottom, panelHeight);
  if (lang) {
    runs.push({
      text: lang,
      x: side + pad,
      y: panelY + pad,
      width: innerWidth,
      height: size,
      fontSize: Math.max(16, size - 4),
      align: 7,
      role: "muted"
    });
  }
  const codeY = panelY + pad + (lang ? size + 8 : 0);
  const highlightLine = scene.code_highlight_line;
  if (highlightLine && highlightLine >= 1 && highlightLine <= lines.length) {
    const prefix = lines.slice(0, highlightLine - 1);
    const mark = lines[highlightLine - 1]!;
    const suffix = lines.slice(highlightLine);
    if (prefix.length) {
      runs.push(runBox(prefix, size, 1.35, innerWidth, side + pad, codeY, "mono", 7, { boxed: true }));
    }
    runs.push(runBox([mark], size, 1.35, innerWidth, side + pad, codeY + lineBlockHeight(prefix.length, size, 1.35), "mono", 7, {
      boxed: true,
      highlight: true
    }));
    if (suffix.length) {
      runs.push(runBox(suffix, size, 1.35, innerWidth, side + pad, codeY + lineBlockHeight(prefix.length + 1, size, 1.35), "mono", 7, { boxed: true }));
    }
  } else {
    runs.push(runBox(lines, size, 1.35, innerWidth, side + pad, codeY, "mono", 7, { boxed: true }));
  }
  runs.unshift({
    text: "",
    x: side,
    y: panelY,
    width: safeWidth,
    height: panelHeight,
    fontSize: size,
    align: 7,
    role: "chrome",
    boxed: true
  });
  } else if (kind === "terminal") {
    const command = scene.terminal_command?.trim() ?? "";
    if (!command) return undefined;
    const output = scene.terminal_output?.trim() ?? "";
    const outLines = output ? splitLines(output, 10) : [];
    const cmdSize = 22;
    const outSize = 20;
    const chromeH = 36;
    const pad = 20;
    const innerWidth = safeWidth - pad * 2;
    const cmdLines = wrapLines(`$ ${command}`, cmdSize, 1, innerWidth, 2);
    const outHeight = outLines.length ? lineBlockHeight(outLines.length, outSize, 1.3) : 0;
    const bodyHeight = lineBlockHeight(cmdLines.length, cmdSize, 1.25) + (outLines.length ? outHeight + 16 : 0);
    const panelHeight = chromeH + pad * 2 + bodyHeight;
    const panelY = centerBlockY(band.top, band.bottom, panelHeight);
    runs.push({
      text: "Terminal",
      x: side,
      y: panelY,
      width: safeWidth,
      height: chromeH,
      fontSize: 18,
      align: 7,
      role: "chrome",
      boxed: true
    });
    runs.push({
      text: "",
      x: side,
      y: panelY + chromeH,
      width: safeWidth,
      height: panelHeight - chromeH,
      fontSize: cmdSize,
      align: 7,
      role: "chrome",
      boxed: true
    });
    runs.push(runBox(cmdLines, cmdSize, 1.25, innerWidth, side + pad, panelY + chromeH + pad, "mono", 7));
    if (outLines.length) {
      const outY = panelY + chromeH + pad + lineBlockHeight(cmdLines.length, cmdSize, 1.25) + 16;
      runs.push(runBox(outLines, outSize, 1.3, innerWidth, side + pad, outY, "muted", 7));
    }
  } else if (kind === "bullets") {
    const items = scene.bullet_items ?? [];
    if (!items.length) return undefined;
    const size = 28;
    const leading = 1.35;
    const bulletLines = items.map((item) => `• ${item.trim()}`);
    const { size: fitSize, height } = fitMonoBlock(bulletLines, safeWidth, band.bottom - band.top, size, leading);
    const y = centerBlockY(band.top, band.bottom, height);
    runs.push(runBox(bulletLines, fitSize, leading, safeWidth, side, y, "bullet", 7));
  } else if (kind === "cta") {
    const line = scene.cta_line?.trim() ?? "";
    if (!line) return undefined;
    const fine = scene.cta_small_print?.trim() ?? "";
    const mainSize = 48;
    const mainLines = wrapLines(line, mainSize, 0, safeWidth, 2);
    const mainFit = overlayFit("title", "title", [line], safeWidth);
    const mainLineSize = mainFit.fontSize ?? mainSize;
    let blockHeight = lineBlockHeight(mainLines.length, mainLineSize, 1.1);
    let fineRun: CardTextRun | undefined;
    if (fine) {
      const fineSize = 22;
      const fineLines = wrapLines(fine, fineSize, 0, safeWidth, 2);
      blockHeight += Math.round(mainLineSize * 0.3) + lineBlockHeight(fineLines.length, fineSize, 1.2);
      const y = centerBlockY(band.top, band.bottom, blockHeight) + blockHeight - lineBlockHeight(fineLines.length, fineSize, 1.2);
      fineRun = runBox(fineLines, fineSize, 1.2, safeWidth, side, y, "muted", 8);
    }
    const mainY = centerBlockY(band.top, band.bottom, blockHeight);
    runs.push(runBox(mainLines, mainLineSize, 1.1, safeWidth, side, mainY, "headline", 8));
    if (fineRun) runs.push(fineRun);
  }

  const blockBottom = runs.reduce((max, run) => Math.max(max, run.y + run.height), 0);
  const caption = layoutCaptionUnder(scene.caption, playRes, blockBottom);
  const insideSafe = runs.every((run) => insideBand(run.y, run.height, band.top, band.bottom))
    && (!caption || insideBand(caption.y, caption.height, band.top, band.bottom));

  return { kind, playRes, runs, insideSafe, caption };
}