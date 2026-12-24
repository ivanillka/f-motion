import test from "node:test";
import assert from "node:assert/strict";
import {
  AccountUnavailableError,
  accessPolicyFromEnv,
  assertOwnerAdmitted,
  provisionUser
} from "../dist/access-policy.js";

const invited = "11111111-1111-4111-8111-111111111111";
const second = "22222222-2222-4222-8222-222222222222";
const third = "33333333-3333-4333-8333-333333333333";

test("verified provisioning remains the local compatibility default", () => {
  const policy = accessPolicyFromEnv({});
  assert.equal(policy.mode, "provision_verified");
  assert.doesNotThrow(() => assertOwnerAdmitted("any-subject", policy));
});

test("hosted access requires invite_only or open_beta", () => {
  assert.throws(
    () => accessPolicyFromEnv({ FENGINE_ENV: "hosted" }),
    /hosted requires FENGINE_ACCESS_MODE=invite_only or open_beta/
  );
  assert.throws(
    () => accessPolicyFromEnv({
      FENGINE_ENV: "hosted",
      FENGINE_ACCESS_MODE: "provision_verified"
    }),
    /hosted requires FENGINE_ACCESS_MODE=invite_only or open_beta/
  );
});

test("hosted invite-only mode requires a valid non-empty allowlist", () => {
  assert.throws(
    () => accessPolicyFromEnv({
      FENGINE_ENV: "hosted",
      FENGINE_ACCESS_MODE: "invite_only"
    }),
    /missing FENGINE_ALLOWED_USER_IDS/
  );
});

test("hosted invite-only admits exact configured Supabase subjects", () => {
  const policy = accessPolicyFromEnv({
    FENGINE_ENV: "hosted",
    FENGINE_ACCESS_MODE: "invite_only",
    FENGINE_ALLOWED_USER_IDS: invited
  });
  assert.doesNotThrow(() => assertOwnerAdmitted(invited, policy));
  assert.throws(
    () => assertOwnerAdmitted(second, policy),
    AccountUnavailableError
  );
});

test("hosted open_beta needs no allowlist and defaults maxUsers to 50", () => {
  const policy = accessPolicyFromEnv({
    FENGINE_ENV: "hosted",
    FENGINE_ACCESS_MODE: "open_beta"
  });
  assert.equal(policy.mode, "open_beta");
  assert.equal(policy.openBetaMaxUsers, 50);
  assert.deepEqual([...policy.allowedOwnerIds], []);
  assert.doesNotThrow(() => assertOwnerAdmitted(second, policy));
});

test("open_beta validates FENGINE_OPEN_BETA_MAX_USERS", () => {
  const base = { FENGINE_ACCESS_MODE: "open_beta" };
  assert.equal(accessPolicyFromEnv({ ...base, FENGINE_OPEN_BETA_MAX_USERS: "100" }).openBetaMaxUsers, 100);
  for (const bad of ["0", "-1", "1.5", "abc", "10001"]) {
    assert.throws(
      () => accessPolicyFromEnv({ ...base, FENGINE_OPEN_BETA_MAX_USERS: bad }),
      /invalid FENGINE_OPEN_BETA_MAX_USERS/
    );
  }
});

test("open_beta still rejects a bad optional allowlist", () => {
  assert.throws(
    () => accessPolicyFromEnv({
      FENGINE_ACCESS_MODE: "open_beta",
      FENGINE_ALLOWED_USER_IDS: "not-a-uuid"
    }),
    /invalid FENGINE_ALLOWED_USER_IDS/
  );
});

test("invite list trims whitespace and normalizes UUID case", () => {
  const policy = accessPolicyFromEnv({
    FENGINE_ACCESS_MODE: "invite_only",
    FENGINE_ALLOWED_USER_IDS: ` ${invited.toUpperCase()} , ${second} `
  });
  assert.deepEqual([...policy.allowedOwnerIds], [invited, second]);
});

test("invite-only rejects missing and empty entries", () => {
  assert.throws(
    () => accessPolicyFromEnv({ FENGINE_ACCESS_MODE: "invite_only" }),
    /missing FENGINE_ALLOWED_USER_IDS/
  );
  assert.throws(
    () => accessPolicyFromEnv({
      FENGINE_ACCESS_MODE: "invite_only",
      FENGINE_ALLOWED_USER_IDS: `${invited},`
    }),
    /invalid FENGINE_ALLOWED_USER_IDS/
  );
});

test("invite-only rejects duplicates", () => {
  assert.throws(
    () => accessPolicyFromEnv({
      FENGINE_ACCESS_MODE: "invite_only",
      FENGINE_ALLOWED_USER_IDS: `${invited},${invited.toUpperCase()}`
    }),
    /duplicate FENGINE_ALLOWED_USER_IDS/
  );
});

test("invite-only rejects malformed IDs", () => {
  assert.throws(
    () => accessPolicyFromEnv({
      FENGINE_ACCESS_MODE: "invite_only",
      FENGINE_ALLOWED_USER_IDS: "not-a-uuid"
    }),
    /invalid FENGINE_ALLOWED_USER_IDS/
  );
});

test("unknown access modes fail startup", () => {
  assert.throws(
    () => accessPolicyFromEnv({ FENGINE_ACCESS_MODE: "public" }),
    /invalid FENGINE_ACCESS_MODE/
  );
});

function memoryProvisionDb() {
  const users = new Set();
  return {
    users,
    async query(sql, params) {
      if (sql.includes("count(*)")) {
        const ownerId = params[0];
        const max = params[1];
        if (users.has(ownerId)) return { rowCount: 0 };
        if (users.size >= max) return { rowCount: 0 };
        users.add(ownerId);
        return { rowCount: 1 };
      }
      if (sql.includes('SELECT 1 FROM "User"')) {
        return { rowCount: users.has(params[0]) ? 1 : 0 };
      }
      if (sql.includes('INSERT INTO "User"')) {
        const ownerId = params[0];
        if (users.has(ownerId)) return { rowCount: 0 };
        users.add(ownerId);
        return { rowCount: 1 };
      }
      throw new Error(`unexpected query: ${sql}`);
    }
  };
}

test("provisionUser caps open_beta sign-ups and always admits allowlisted UUIDs", async () => {
  const capped = {
    mode: "open_beta",
    allowedOwnerIds: new Set([invited]),
    openBetaMaxUsers: 1
  };
  const db = memoryProvisionDb();
  assert.equal(await provisionUser(db, second, capped), true);
  assert.equal(await provisionUser(db, third, capped), false);
  assert.equal(db.users.size, 1);
  assert.equal(await provisionUser(db, invited.toUpperCase(), capped), true);
  assert.equal(db.users.size, 2);
});

test("provisionUser never caps invite_only provisioning", async () => {
  const policy = {
    mode: "invite_only",
    allowedOwnerIds: new Set([invited]),
    openBetaMaxUsers: 1
  };
  const db = memoryProvisionDb();
  assert.equal(await provisionUser(db, invited, policy), true);
  assert.equal(await provisionUser(db, second, policy), true);
  assert.equal(db.users.size, 2);
});