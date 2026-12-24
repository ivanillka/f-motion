-- Operator-only usage aggregates for hosted open beta. Not exposed to the Data API.

CREATE SCHEMA IF NOT EXISTS fmotion_report;

CREATE VIEW fmotion_report.weekly_user_usage AS
SELECT
  l."ownerId" AS owner_id,
  date_trunc('week', l."createdAt")::date AS week_start,
  COUNT(*) FILTER (WHERE l.reason = 'render_final')::integer AS finals,
  COUNT(*) FILTER (WHERE l.reason = 'render_preview')::integer AS previews,
  date_trunc('week', f.first_at)::date AS first_week,
  (
    date_trunc('week', f.first_at)::date < date_trunc('week', l."createdAt")::date
  ) AS is_returning
FROM "UsageLedger" l
INNER JOIN (
  SELECT "ownerId", MIN("createdAt") AS first_at
  FROM "UsageLedger"
  GROUP BY "ownerId"
) f ON f."ownerId" = l."ownerId"
WHERE l.reason IN ('render_preview', 'render_final')
GROUP BY l."ownerId", date_trunc('week', l."createdAt")::date, f.first_at;

CREATE VIEW fmotion_report.weekly_summary AS
WITH activity AS (
  SELECT
    week_start,
    COUNT(DISTINCT owner_id)::integer AS active_users,
    COUNT(DISTINCT owner_id) FILTER (WHERE is_returning)::integer AS returning_users,
    COALESCE(SUM(finals), 0)::integer AS reels,
    COALESCE(SUM(previews), 0)::integer AS previews
  FROM fmotion_report.weekly_user_usage
  GROUP BY week_start
),
newbies AS (
  SELECT
    date_trunc('week', first_at)::date AS week_start,
    COUNT(*)::integer AS new_users
  FROM (
    SELECT "ownerId", MIN("createdAt") AS first_at
    FROM "UsageLedger"
    GROUP BY "ownerId"
  ) first_ledger
  GROUP BY 1
),
retained AS (
  SELECT
    cur.week_start,
    COUNT(DISTINCT cur.owner_id)::integer AS retained_users
  FROM fmotion_report.weekly_user_usage cur
  INNER JOIN fmotion_report.weekly_user_usage prev
    ON prev.owner_id = cur.owner_id
    AND prev.week_start = cur.week_start - 7
  GROUP BY cur.week_start
)
SELECT
  a.week_start,
  a.active_users,
  COALESCE(n.new_users, 0) AS new_users,
  a.returning_users,
  COALESCE(r.retained_users, 0) AS retained_users,
  a.reels,
  a.previews,
  ROUND(a.reels::numeric / NULLIF(a.active_users, 0), 2) AS reels_per_active_user,
  ROUND(a.returning_users::numeric / NULLIF(a.active_users, 0), 2) AS return_rate
FROM activity a
LEFT JOIN newbies n ON n.week_start = a.week_start
LEFT JOIN retained r ON r.week_start = a.week_start;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON SCHEMA fmotion_report FROM anon;
    REVOKE ALL ON ALL TABLES IN SCHEMA fmotion_report FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON SCHEMA fmotion_report FROM authenticated;
    REVOKE ALL ON ALL TABLES IN SCHEMA fmotion_report FROM authenticated;
  END IF;
END $$;