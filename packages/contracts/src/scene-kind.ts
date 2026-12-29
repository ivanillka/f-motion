import type { Scene } from "./index.js";

/** Default scene: a picture or clip fills the frame. */
export const sceneKinds = ["picture", "title", "code", "terminal", "bullets", "cta"] as const;
export type SceneKind = (typeof sceneKinds)[number];

const CARD_KINDS = new Set<SceneKind>(["title", "code", "terminal", "bullets", "cta"]);

export function sceneKindOf(scene: Pick<Scene, "kind">): SceneKind {
  const kind = scene.kind;
  if (kind === undefined) return "picture";
  return kind;
}

export function isCardSceneKind(kind: SceneKind): boolean {
  return CARD_KINDS.has(kind);
}

export function sceneNeedsMedia(scene: Pick<Scene, "kind" | "media_id">): boolean {
  return sceneKindOf(scene) === "picture";
}

function nonEmptyString(value: unknown, max: number): value is string {
  return typeof value === "string" && !!value.trim() && value === value.trim() && value.length <= max;
}

function optionalTrimmedString(value: unknown, max: number): boolean {
  if (value === undefined) return true;
  if (typeof value !== "string") return false;
  return value.length <= max && value === value.trim();
}

/** Card-only fields must be absent on picture scenes. */
export function cardFieldsOnlyOnCards(value: Record<string, unknown>, kind: SceneKind): boolean {
  const cardKeys = [
    "card_heading",
    "card_body",
    "code_text",
    "code_lang",
    "code_highlight_line",
    "terminal_command",
    "terminal_output",
    "bullet_items",
    "cta_line",
    "cta_small_print"
  ];
  if (kind === "picture") {
    return cardKeys.every((key) => !(key in value));
  }
  return true;
}

export function validateSceneKindFields(value: Record<string, unknown>, kind: SceneKind): boolean {
  if (!cardFieldsOnlyOnCards(value, kind)) return false;
  if (kind === "picture") return true;
  if (kind === "title") {
    return nonEmptyString(value.card_heading, 80)
      && optionalTrimmedString(value.card_body, 240);
  }
  if (kind === "code") {
    if (!nonEmptyString(value.code_text, 2000)) return false;
    if ("code_lang" in value && value.code_lang !== undefined
      && (typeof value.code_lang !== "string" || value.code_lang.length > 40 || value.code_lang !== value.code_lang.trim())) {
      return false;
    }
    if ("code_highlight_line" in value && value.code_highlight_line !== undefined) {
      if (!Number.isInteger(value.code_highlight_line) || (value.code_highlight_line as number) < 1) return false;
    }
    return true;
  }
  if (kind === "terminal") {
    return nonEmptyString(value.terminal_command, 240)
      && optionalTrimmedString(value.terminal_output, 2000);
  }
  if (kind === "bullets") {
    if (!Array.isArray(value.bullet_items) || value.bullet_items.length < 1 || value.bullet_items.length > 8) {
      return false;
    }
    return value.bullet_items.every((item) => nonEmptyString(item, 120));
  }
  if (kind === "cta") {
    return nonEmptyString(value.cta_line, 80)
      && optionalTrimmedString(value.cta_small_print, 120);
  }
  return false;
}

/** True when a card scene has the text its kind requires (no media). */
export function sceneCardContentReady(scene: Scene): boolean {
  const kind = sceneKindOf(scene);
  if (!isCardSceneKind(kind)) return true;
  return validateSceneKindFields(scene as unknown as Record<string, unknown>, kind);
}