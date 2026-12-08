import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_CONNECTORS } from "../src/connectors/defaults.ts";
import {
  connectorCanFillPicture,
  createConnectorRegistry,
  lockedPictureActionCopy,
  pictureConnectors,
  scenePictureActions,
  sourcesRowConnectors
} from "../src/connectors/registry.ts";

describe("connectors registry", () => {
  it("lists default picture-capable connectors", () => {
    const registry = createConnectorRegistry(DEFAULT_CONNECTORS);
    const ids = registry.list().map((item) => item.id);
    assert.deepEqual(ids, ["own", "pexels", "civitai", "fal"]);
    for (const item of registry.list()) {
      assert.equal(connectorCanFillPicture(item), true);
    }
  });

  it("never treats an audio-only connector as a picture source", () => {
    const registry = createConnectorRegistry(DEFAULT_CONNECTORS);
    registry.register({
      id: "voice-lib",
      label: "Voice library",
      capabilities: ["audio"],
      auth: "none",
      costClass: "free",
      licence: "Test",
      mayFillPicture: true,
      detail: "Audio only",
      unlockHint: "Connect voice library"
    });
    const views = pictureConnectors(registry.list(), {
      own: { connected: true, enabled: true },
      "voice-lib": { connected: true, enabled: true }
    });
    assert.ok(!views.some((item) => item.id === "voice-lib"));
    const actions = scenePictureActions(views);
    assert.ok(!actions.some((action) => action.kind === "connector" && action.connector.id === "voice-lib"));
  });

  it("Sources row and scene actions render from the registry, including a new test connector", () => {
    const registry = createConnectorRegistry(DEFAULT_CONNECTORS);
    registry.register({
      id: "cms-test",
      label: "CMS library",
      capabilities: ["image"],
      auth: "none",
      costClass: "free",
      licence: "Test CMS",
      mayFillPicture: true,
      detail: "Images from CMS",
      unlockHint: "Connect CMS"
    });
    const views = pictureConnectors(registry.list(), {
      own: { connected: true, enabled: true },
      pexels: { connected: true, enabled: true },
      civitai: { connected: false, enabled: true },
      fal: { connected: false, enabled: true, autoFill: false },
      "cms-test": { connected: true, enabled: true }
    });
    const sources = sourcesRowConnectors(views).map((item) => item.id);
    assert.ok(sources.includes("own"));
    assert.ok(sources.includes("pexels"));
    assert.ok(sources.includes("cms-test"));
    assert.ok(!sources.includes("civitai"));
    assert.ok(!sources.includes("fal"));
    const actionLabels = scenePictureActions(views).map((action) =>
      action.kind === "leave_empty" ? action.label : action.label
    );
    assert.ok(actionLabels.includes("Add my photo"));
    assert.ok(actionLabels.includes("Search Pexels"));
    assert.ok(actionLabels.includes("Use CMS library"));
    assert.ok(actionLabels.includes("Leave it empty"));
  });

  it("names what unlocks a locked connector", () => {
    const pexels = DEFAULT_CONNECTORS.find((item) => item.id === "pexels");
    assert.ok(pexels);
    assert.match(lockedPictureActionCopy(pexels), /Pexels key in Settings/i);
    const fal = DEFAULT_CONNECTORS.find((item) => item.id === "fal");
    assert.ok(fal);
    assert.match(lockedPictureActionCopy(fal), /paid credits/i);
  });
});
