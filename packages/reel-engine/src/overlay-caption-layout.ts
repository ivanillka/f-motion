/**
 * One layout pass for scene captions on 9:16 reels. The worker ASS builder, the
 * studio seek, and the project check read this module so preview and export
 * share the same wrap, line cap, font steps, and safe box.
 */
import {
  OVERLAY_DEFAULT_MARGIN_V,
  OVERLAY_GLYPH_ADVANCE,
  OVERLAY_MIN_SCALE,
  OVERLAY_PLAYRES_HEIGHT,
  OVERLAY_PLAYRES_WIDTH,
  OVERLAY_SAFE_INSET,
  chunkOverlayWord,
  fitOverlayText,
  overlayAlign,
  overlayPillPad,
  overlayPlacement,
  overlaySafeWidth,
  overlaySideMargin,
  overlayType,
  type OverlayFace,
  type OverlayLook,
  type OverlayPlace,
  type OverlayTextFit
} from "./overlay-type.js";

/** Top dead band as a fraction of frame height on portrait 9:16. */
export const OVERLAY_SAFE_TOP_FRAC = 0.15;
/** Bottom dead band as a fraction of frame height on portrait 9:16. */
export const OVERLAY_SAFE_BOTTOM_FRAC = 0.2;
export const OVERLAY_CAPTION_MAX_LINES = 3;
/** Compact caption size in PlayRes units when the media already carries text. */
export const OVERLAY_CAPTION_COMPACT_SIZE = 21;

export interface SceneCaptionLayoutInput {
  text: string;
  look: OverlayLook;
  place?: OverlayPlace;
  hasTitle?: boolean;
  /** Scene flag: move the caption to the lower safe band with compact type. */
  mediaHasOwnText?: boolean;
  playResWidth?: number;
  playResHeight?: number;
}

export interface SceneCaptionLayout {
  place: OverlayPlace;
  align: number;
  titleV: number;
  captionV: number;
  marginL: number;
  marginR: number;
  fontSize: number;
  fit: OverlayTextFit;
  lines: number;
  box: { x: number; y: number; width: number; height: number };
  insideSafe: boolean;
}

function textWidth(text: string, size: number, spacing: number): number {
  const chars = text.length;
  if (!chars) return 0;
  return chars * size * OVERLAY_GLYPH_ADVANCE + Math.max(0, chars - 1) * spacing;
}

function wrappedWidth(text: string, size: number, spacing: number, safeWidth: number): number {
  const tokens = text.split(/\s+/u).filter(Boolean);
  if (!tokens.length) return 0;
  const space = size * OVERLAY_GLYPH_ADVANCE + spacing;
  let line = 0;
  let widest = 0;
  for (const token of tokens) {
    const word = Math.min(safeWidth, textWidth(token, size, spacing));
    if (line > 0 && line + space + word > safeWidth) {
      widest = Math.max(widest, line);
      line = word;
    } else {
      line = line > 0 ? line + space + word : word;
    }
  }
  return Math.min(safeWidth, Math.max(widest, line));
}

function lineCount(text: string, size: number, spacing: number, safeWidth: number): number {
  const tokens = text.split(/\s+/u).filter(Boolean);
  if (!tokens.length) return 0;
  const space = size * OVERLAY_GLYPH_ADVANCE + spacing;
  let line = 0;
  let lines = 1;
  for (const token of tokens) {
    const word = Math.min(safeWidth, textWidth(token, size, spacing));
    if (line > 0 && line + space + word > safeWidth) {
      lines += 1;
      line = word;
    } else {
      line = line > 0 ? line + space + word : word;
    }
  }
  return lines;
}

function portrait916(width: number, height: number): boolean {
  return height > width;
}

function verticalSafeBand(height: number, portrait: boolean): { top: number; bottom: number } {
  if (!portrait) return { top: 0, bottom: height };
  return {
    top: Math.round(height * OVERLAY_SAFE_TOP_FRAC),
    bottom: height - Math.round(height * OVERLAY_SAFE_BOTTOM_FRAC)
  };
}

function pillPadUnits(face: OverlayFace, size: number, look: OverlayLook): number {
  return face.pill ? face.outline : Math.round(size * overlayPillPad(look));
}

function captionBox(
  text: string,
  face: OverlayFace,
  size: number,
  align: number,
  marginV: number,
  look: OverlayLook,
  playResWidth: number,
  playResHeight: number
): { x: number; y: number; width: number; height: number } | undefined {
  const safeWidth = overlaySafeWidth(playResWidth, look);
  const width = Math.min(safeWidth, wrappedWidth(text, size, face.spacing, safeWidth));
  if (width <= 0) return undefined;
  const lines = lineCount(text, size, face.spacing, safeWidth);
  const pad = pillPadUnits(face, size, look);
  const height = lines * size * face.lineHeight + 2 * pad;
  const side = overlaySideMargin(playResWidth, look);
  if (align === 8) {
    const top = marginV > 0 ? marginV : OVERLAY_DEFAULT_MARGIN_V;
    return { x: (playResWidth - width) / 2 - pad, y: top - pad, width: width + 2 * pad, height };
  }
  if (align === 7) {
    const top = marginV > 0 ? marginV : OVERLAY_DEFAULT_MARGIN_V;
    return { x: side - pad, y: top - pad, width: width + 2 * pad, height };
  }
  if (align === 2 || align === 1) {
    const bottom = marginV > 0 ? marginV : OVERLAY_DEFAULT_MARGIN_V;
    const y = playResHeight - bottom - height;
    const x = align === 1 ? side - pad : (playResWidth - width) / 2 - pad;
    return { x, y, width: width + 2 * pad, height };
  }
  if (align === 5 || align === 4) {
    const midY = (playResHeight - height) / 2;
    const x = (playResWidth - width) / 2 - pad;
    return { x, y: midY, width: width + 2 * pad, height };
  }
  return undefined;
}

function fitsSafeBand(
  box: { y: number; height: number },
  band: { top: number; bottom: number }
): boolean {
  return box.y >= band.top && box.y + box.height <= band.bottom;
}

function fitsFrame(
  box: { x: number; y: number; width: number; height: number },
  playResWidth: number,
  playResHeight: number
): boolean {
  return (
    box.x >= 0
    && box.y >= 0
    && box.x + box.width <= playResWidth
    && box.y + box.height <= playResHeight
  );
}

function needsCaptionSafeFit(look: OverlayLook): boolean {
  return look === "caption" || look === "title";
}

function packLayout(
  input: SceneCaptionLayoutInput,
  place: OverlayPlace,
  layout: ReturnType<typeof overlayPlacement>,
  align: number,
  margin: number,
  useSize: number,
  fit: OverlayTextFit,
  lines: number,
  box: { x: number; y: number; width: number; height: number },
  insideSafe: boolean
): SceneCaptionLayout {
  const emptyFit = useSize === overlayType[input.look].caption.size ? {} : { fontSize: useSize };
  return {
    place,
    align,
    titleV: layout.titleV,
    captionV: margin,
    marginL: layout.marginL,
    marginR: layout.marginR,
    fontSize: useSize,
    fit: fit.chunk ? fit : (fit.fontSize ? fit : emptyFit),
    lines,
    box,
    insideSafe
  };
}

/**
 * Lay out one caption line for export and preview. Short copy that already fits
 * at the style size keeps the legacy margins; long copy wraps to three lines,
 * steps the font down, and clamps the box inside the portrait safe band.
 */
export function layoutSceneCaption(input: SceneCaptionLayoutInput): SceneCaptionLayout | undefined {
  const text = input.text.trim();
  if (!text || !needsCaptionSafeFit(input.look)) return undefined;

  const playResWidth = input.playResWidth ?? OVERLAY_PLAYRES_WIDTH;
  const playResHeight = input.playResHeight ?? OVERLAY_PLAYRES_HEIGHT;
  const portrait = portrait916(playResWidth, playResHeight);
  const band = verticalSafeBand(playResHeight, portrait);
  const face = overlayType[input.look].caption;
  const place: OverlayPlace = input.mediaHasOwnText ? "bottom" : (input.place ?? "bottom");
  const layout = overlayPlacement(input.look, place, Boolean(input.hasTitle), true);
  const align = overlayAlign(input.look, place);
  const safeWidth = overlaySafeWidth(playResWidth, input.look);
  const baseSize = input.mediaHasOwnText ? OVERLAY_CAPTION_COMPACT_SIZE : face.size;
  const minSize = Math.max(16, Math.floor(face.size * OVERLAY_MIN_SCALE));

  let captionV = layout.captionV;
  if (input.mediaHasOwnText && portrait) {
    captionV = Math.max(captionV, Math.round(playResHeight * OVERLAY_SAFE_BOTTOM_FRAC));
  }

  const defaultMargin = captionV;
  const defaultFit = fitOverlayText([text], baseSize, safeWidth);
  const defaultSize = defaultFit.fontSize ?? baseSize;
  const defaultLines = lineCount(text, defaultSize, face.spacing, safeWidth);
  const defaultBox = captionBox(
    text,
    face,
    defaultSize,
    align,
    defaultMargin,
    input.look,
    playResWidth,
    playResHeight
  );

  const legacyOk = !input.mediaHasOwnText
    && defaultLines <= OVERLAY_CAPTION_MAX_LINES
    && !defaultFit.chunk
    && defaultBox
    && fitsFrame(defaultBox, playResWidth, playResHeight);

  if (legacyOk) {
    return packLayout(
      input,
      place,
      layout,
      align,
      defaultMargin,
      defaultSize,
      defaultFit,
      defaultLines,
      defaultBox,
      true
    );
  }

  const tryLayout = (at: number, margin: number): SceneCaptionLayout | undefined => {
    const wordFit = fitOverlayText([text], at, safeWidth);
    if (wordFit.chunk) {
      const box = captionBox(text, face, at, align, margin, input.look, playResWidth, playResHeight);
      if (!box) return undefined;
      return packLayout(input, place, layout, align, margin, at, wordFit, 1, box, false);
    }
    const useSize = wordFit.fontSize ?? at;
    const lines = lineCount(text, useSize, face.spacing, safeWidth);
    const box = captionBox(text, face, useSize, align, margin, input.look, playResWidth, playResHeight);
    if (!box || !fitsFrame(box, playResWidth, playResHeight)) return undefined;
    const inside = lines <= OVERLAY_CAPTION_MAX_LINES
      && !wordFit.chunk
      && (!portrait || fitsSafeBand(box, band));
    return packLayout(input, place, layout, align, margin, useSize, wordFit, lines, box, inside);
  };

  let best: SceneCaptionLayout | undefined;
  for (let at = baseSize; at >= minSize; at -= 1) {
    for (let margin = captionV; margin <= playResHeight; margin += portrait ? 8 : 0) {
      const candidate = tryLayout(at, margin);
      if (!candidate) continue;
      if (candidate.insideSafe) return candidate;
      best = candidate;
      if (!portrait) break;
    }
    if (best?.insideSafe) break;
  }

  if (best && portrait && best.box) {
    const lifted = Math.min(best.box.y, band.bottom - best.box.height);
    const clampedY = Math.max(band.top, lifted);
    const margin = playResHeight - (clampedY + best.box.height);
    if (margin >= 0) {
      const box = { ...best.box, y: clampedY };
      best = {
        ...best,
        captionV: margin,
        box,
        insideSafe: fitsSafeBand(box, band) && best.lines <= OVERLAY_CAPTION_MAX_LINES && !best.fit.chunk
      };
    }
  }

  if (best && !best.insideSafe) {
    const overflowFit = fitOverlayText([text], minSize, safeWidth);
    if (overflowFit.chunk) best = { ...best, fit: overflowFit, insideSafe: false };
  }
  return best;
}

/** True when the scene stores the media-text flag. */
export function sceneMediaHasOwnText(scene: { media_has_own_text?: boolean }): boolean {
  return scene.media_has_own_text === true;
}

/** Side inset as a fraction of width; matches {@link OVERLAY_SAFE_INSET}. */
export function overlaySafeInsetFraction(): number {
  return OVERLAY_SAFE_INSET;
}

export { chunkOverlayWord, lineCount as overlayCaptionLineCount, wrappedWidth as overlayCaptionWrappedWidth };