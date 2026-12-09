import type { ConnectorDefinition } from "./registry";

/** Built-in connectors. Adding a source = one entry here + one adapter. */
export const DEFAULT_CONNECTORS: readonly ConnectorDefinition[] = [
  {
    id: "own",
    label: "My photos",
    capabilities: ["image", "video"],
    auth: "none",
    costClass: "free",
    licence: "Your files. You keep the rights you already have.",
    mayFillPicture: true,
    detail: "Photos and clips from this device",
    unlockHint: "Upload a photo from this device"
  },
  {
    id: "pexels",
    label: "Pexels",
    capabilities: ["image", "video"],
    auth: "user_key",
    costClass: "byok",
    licence: "Pexels licence. Free with your own API key.",
    mayFillPicture: true,
    detail: "Free stock photos and clips",
    unlockHint: "Add your Pexels key in Settings"
  },
  {
    id: "civitai",
    label: "Civitai",
    capabilities: ["image", "video"],
    auth: "user_key",
    costClass: "byok",
    licence: "Civitai creator licence. Uses your Civitai key.",
    mayFillPicture: true,
    detail: "Community stills and clips",
    unlockHint: "Add your Civitai key in Settings"
  },
  {
    id: "fal",
    label: "FAL",
    capabilities: ["image", "video"],
    auth: "paid_credits",
    costClass: "paid",
    licence: "Generated media. Uses paid credits, asks first.",
    mayFillPicture: true,
    detail: "Generate a still or clip",
    unlockHint: "Uses paid credits, asks first"
  }
];
