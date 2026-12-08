/**
 * One registry for every media source. Sources row and scene one-tap actions
 * render from this list; an audio-only connector can never fill a picture.
 */

export type ConnectorCapability = "image" | "video" | "audio";
export type ConnectorAuth = "none" | "user_key" | "paid_credits";
export type ConnectorCostClass = "free" | "byok" | "paid";

export type ConnectorId = string;

export interface ConnectorAdapter {
  /** Search or attach for one scene; returns false when the owner must act. */
  fillScene?: (input: { projectId: string; sceneId: string; query: string }) => Promise<boolean>;
  /** Open the picker or upload path for this connector. */
  pickForScene?: (input: { sceneId: string }) => void;
}

export interface ConnectorDefinition {
  id: ConnectorId;
  label: string;
  capabilities: readonly ConnectorCapability[];
  auth: ConnectorAuth;
  costClass: ConnectorCostClass;
  licence: string;
  /** When false, never offered as a picture source even if capable. */
  mayFillPicture: boolean;
  /** Tooltip / chip detail. */
  detail: string;
  /** Unlock sentence when locked (padlock copy). */
  unlockHint: string;
  adapter?: ConnectorAdapter;
}

export interface ConnectorRuntimeState {
  connected: boolean;
  enabled: boolean;
  autoFill: boolean;
}

export type ConnectorView = ConnectorDefinition & ConnectorRuntimeState;

/** A connector can fill a picture only with image or video capability and mayFillPicture. */
export function connectorCanFillPicture(connector: Pick<ConnectorDefinition, "capabilities" | "mayFillPicture">): boolean {
  if (!connector.mayFillPicture) return false;
  return connector.capabilities.some((cap) => cap === "image" || cap === "video");
}

export function createConnectorRegistry(seed: readonly ConnectorDefinition[] = []): {
  list: () => ConnectorDefinition[];
  get: (id: ConnectorId) => ConnectorDefinition | undefined;
  register: (connector: ConnectorDefinition) => void;
} {
  const byId = new Map<ConnectorId, ConnectorDefinition>();
  for (const item of seed) byId.set(item.id, item);
  return {
    list: () => [...byId.values()],
    get: (id) => byId.get(id),
    register: (connector) => {
      byId.set(connector.id, connector);
    }
  };
}

export function pictureConnectors(
  registry: ReadonlyArray<ConnectorDefinition>,
  state: Readonly<Record<string, Partial<ConnectorRuntimeState>>>
): ConnectorView[] {
  return registry
    .filter(connectorCanFillPicture)
    .map((connector) => {
      const runtime = state[connector.id] ?? {};
      const connected = runtime.connected === true
        || connector.auth === "none";
      const enabled = runtime.enabled !== false;
      const autoFill = connector.costClass === "paid"
        ? runtime.autoFill === true
        : runtime.autoFill !== false;
      return {
        ...connector,
        connected,
        enabled,
        autoFill
      };
    })
    .filter((connector) => connector.enabled);
}

/** Sources row: connected picture connectors only. */
export function sourcesRowConnectors(views: readonly ConnectorView[]): ConnectorView[] {
  return views.filter((connector) => connector.connected && connectorCanFillPicture(connector));
}

/** Scene one-tap actions from connected picture connectors, plus Leave empty. */
export type ScenePictureAction =
  | { kind: "connector"; connector: ConnectorView; label: string }
  | { kind: "leave_empty"; label: "Leave it empty" };

export function scenePictureActions(views: readonly ConnectorView[]): ScenePictureAction[] {
  const actions: ScenePictureAction[] = sourcesRowConnectors(views).map((connector) => ({
    kind: "connector" as const,
    connector,
    label: connector.id === "own"
      ? "Add my photo"
      : connector.id === "pexels"
        ? "Search Pexels"
        : connector.id === "civitai"
          ? "Search Civitai"
          : `Use ${connector.label}`
  }));
  actions.push({ kind: "leave_empty", label: "Leave it empty" });
  return actions;
}

export function lockedPictureActionCopy(connector: ConnectorDefinition): string {
  return connector.unlockHint || `Add your ${connector.label} key in Settings`;
}
