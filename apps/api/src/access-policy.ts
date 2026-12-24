export type AccessMode = "provision_verified" | "invite_only" | "open_beta";

export interface AccessPolicy {
  mode: AccessMode;
  allowedOwnerIds: ReadonlySet<string>;
  openBetaMaxUsers: number;
}

export class AccountUnavailableError extends Error {
  constructor() {
    super("account unavailable");
  }
}

const supabaseUserId = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface ProvisionDb {
  query(
    text: string,
    params?: unknown[]
  ): Promise<{ rowCount: number | null }>;
}

function parseAllowedUserIds(
  raw: string | undefined,
  required: boolean
): ReadonlySet<string> {
  if (!raw?.trim()) {
    if (required) throw new Error("missing FENGINE_ALLOWED_USER_IDS");
    return new Set();
  }
  const values = raw.split(",").map((value) => value.trim().toLowerCase());
  if (values.some((value) => !value || !supabaseUserId.test(value))) {
    throw new Error("invalid FENGINE_ALLOWED_USER_IDS");
  }
  const allowedOwnerIds = new Set(values);
  if (allowedOwnerIds.size !== values.length) {
    throw new Error("duplicate FENGINE_ALLOWED_USER_IDS");
  }
  return allowedOwnerIds;
}

function openBetaMaxUsersFromEnv(
  raw: string | undefined
): number {
  const value = raw?.trim();
  if (!value) return 50;
  if (!/^\d+$/.test(value)) {
    throw new Error("invalid FENGINE_OPEN_BETA_MAX_USERS");
  }
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 10000) {
    throw new Error("invalid FENGINE_OPEN_BETA_MAX_USERS");
  }
  return n;
}

export function accessPolicyFromEnv(
  env: Record<string, string | undefined>
): AccessPolicy {
  const mode = env.FENGINE_ACCESS_MODE || "provision_verified";
  if (
    mode !== "provision_verified" &&
    mode !== "invite_only" &&
    mode !== "open_beta"
  ) {
    throw new Error("invalid FENGINE_ACCESS_MODE");
  }
  if (
    env.FENGINE_ENV === "hosted" &&
    mode !== "invite_only" &&
    mode !== "open_beta"
  ) {
    throw new Error(
      "hosted requires FENGINE_ACCESS_MODE=invite_only or open_beta"
    );
  }
  if (mode === "provision_verified") {
    return { mode, allowedOwnerIds: new Set(), openBetaMaxUsers: 50 };
  }
  if (mode === "open_beta") {
    return {
      mode,
      allowedOwnerIds: parseAllowedUserIds(env.FENGINE_ALLOWED_USER_IDS, false),
      openBetaMaxUsers: openBetaMaxUsersFromEnv(env.FENGINE_OPEN_BETA_MAX_USERS)
    };
  }

  const allowedOwnerIds = parseAllowedUserIds(env.FENGINE_ALLOWED_USER_IDS, true);
  // ponytail: an env allowlist fits a private demo. Ceiling: operator-managed
  // UUIDs. Upgrade: database-backed invitations when self-service access exists.
  return { mode, allowedOwnerIds, openBetaMaxUsers: 50 };
}

export function assertOwnerAdmitted(ownerId: string, policy: AccessPolicy): void {
  if (policy.mode === "invite_only" && !policy.allowedOwnerIds.has(ownerId.toLowerCase())) {
    console.error("invite_only denied", ownerId);
    throw new AccountUnavailableError();
  }
}

export async function provisionUser(
  db: ProvisionDb,
  ownerId: string,
  policy: AccessPolicy
): Promise<boolean> {
  const allowlisted =
    policy.mode === "open_beta" &&
    policy.allowedOwnerIds.has(ownerId.toLowerCase());

  if (policy.mode === "open_beta" && !allowlisted) {
    // ponytail: concurrent first sign-ins may briefly exceed the seat cap.
    // Ceiling: a few extra User rows under burst. Upgrade: pg_advisory_xact_lock.
    const result = await db.query(
      `INSERT INTO "User" (id, state)
       SELECT $1, 'active'
       WHERE (SELECT count(*)::int FROM "User") < $2
       ON CONFLICT (id) DO NOTHING`,
      [ownerId, policy.openBetaMaxUsers]
    );
    const inserted = (result.rowCount ?? 0) > 0;
    if (!inserted) {
      const existing = await db.query(`SELECT 1 FROM "User" WHERE id = $1`, [ownerId]);
      if ((existing.rowCount ?? 0) === 0) {
        console.error("open_beta full", ownerId);
      }
    }
    return inserted;
  }

  const result = await db.query(
    `INSERT INTO "User" (id, state) VALUES ($1, 'active') ON CONFLICT (id) DO NOTHING`,
    [ownerId]
  );
  return (result.rowCount ?? 0) > 0;
}