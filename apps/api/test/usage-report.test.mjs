import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import pg from "pg";

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error("TEST_DATABASE_URL is required");

const ownerA = "11111111-1111-4111-8111-111111111111";
const ownerB = "22222222-2222-4222-8222-222222222222";
const ownerC = "33333333-3333-4333-8333-333333333333";

test("usage report views aggregate weekly studio activity from UsageLedger", async () => {
  const schema = `usage_report_${randomUUID().replaceAll("-", "_")}`;
  const admin = new pg.Pool({ connectionString: databaseUrl });
  await admin.query(`CREATE SCHEMA "${schema}"`);
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    options: `-c search_path=${schema}`
  });
  try {
    await pool.query(`
      CREATE TABLE "UsageLedger" (
        id TEXT PRIMARY KEY,
        "ownerId" TEXT NOT NULL,
        delta INTEGER NOT NULL,
        reason TEXT NOT NULL,
        "idempotencyKey" TEXT NOT NULL,
        "createdAt" TIMESTAMP(3) NOT NULL
      )
    `);
    const migrationSql = (await readFile(
      new URL("../../../prisma/migrations/20261224210000_usage_report_views/migration.sql", import.meta.url),
      "utf8"
    )).replaceAll("fmotion_report", schema);
    await pool.query(migrationSql);

    const seed = [
      ["a-grant", ownerA, "free_grant", "2025-01-07 10:00:00"],
      ["b-grant", ownerB, "free_grant", "2025-01-07 11:00:00"],
      ["b-final-w1", ownerB, "render_final", "2025-01-08 12:00:00"],
      ["a-preview-w2", ownerA, "render_preview", "2025-01-14 10:00:00"],
      ["a-final-w2", ownerA, "render_final", "2025-01-15 10:00:00"],
      ["a-preview-w3", ownerA, "render_preview", "2025-01-21 10:00:00"],
      ["b-final-w3", ownerB, "render_final", "2025-01-22 10:00:00"],
      ["c-grant", ownerC, "free_grant", "2025-01-21 11:00:00"],
      ["c-preview-w3", ownerC, "render_preview", "2025-01-22 10:00:00"],
      ["a-top-up", ownerA, "top_up", "2025-01-21 12:00:00"]
    ];
    for (const [id, ownerId, reason, createdAt] of seed) {
      await pool.query(
        `INSERT INTO "UsageLedger" (id, "ownerId", delta, reason, "idempotencyKey", "createdAt")
         VALUES ($1, $2, 1, $3, $1, $4::timestamp)`,
        [id, ownerId, reason, createdAt]
      );
    }

    const result = await pool.query(`
      SELECT
        week_start::text,
        active_users,
        new_users,
        returning_users,
        retained_users,
        reels,
        previews,
        reels_per_active_user,
        return_rate
      FROM ${schema}.weekly_summary
      ORDER BY week_start
    `);

    assert.deepEqual(result.rows, [
      {
        week_start: "2025-01-06",
        active_users: 1,
        new_users: 2,
        returning_users: 0,
        retained_users: 0,
        reels: 1,
        previews: 0,
        reels_per_active_user: "1.00",
        return_rate: "0.00"
      },
      {
        week_start: "2025-01-13",
        active_users: 1,
        new_users: 0,
        returning_users: 1,
        retained_users: 0,
        reels: 1,
        previews: 1,
        reels_per_active_user: "1.00",
        return_rate: "1.00"
      },
      {
        week_start: "2025-01-20",
        active_users: 3,
        new_users: 1,
        returning_users: 2,
        retained_users: 1,
        reels: 1,
        previews: 2,
        reels_per_active_user: "0.33",
        return_rate: "0.67"
      }
    ]);
  } finally {
    await pool.end();
    await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.end();
  }
});