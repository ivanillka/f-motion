import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import test from "node:test";
import { assertHostedWebEnvironment, deployPages, parseDeployArgs } from "./deploy-pages.mjs";

const hostedEnv = {
  VITE_SUPABASE_URL: "https://example.supabase.co",
  VITE_SUPABASE_ANON_KEY: "synthetic-public-browser-key"
};

test("dry-run resolves the app directory without executing build or network commands", () => {
  const calls = [];
  deployPages(
    parseDeployArgs(["--project-name", "f-motion", "--dry-run"]),
    (...args) => calls.push(args),
    "/repo"
  );

  assert.deepEqual(calls, []);
});

test("deployment builds and verifies before invoking Wrangler from apps/web", () => {
  const calls = [];
  deployPages(
    parseDeployArgs(["--project-name", "f-motion"]),
    (command, args, cwd) => calls.push({ command, args, cwd }),
    "/repo",
    hostedEnv
  );

  assert.deepEqual(calls, [
    { command: "npm", args: ["run", "build:pages"], cwd: "/repo" },
    {
      command: "npx",
      args: ["--yes", "wrangler", "pages", "deploy", "dist", "--project-name", "f-motion", "--branch", "main"],
      cwd: "/repo/apps/web"
    }
  ]);
});

test("deployment fails closed before build when hosted sign-in configuration is missing", () => {
  const calls = [];
  assert.throws(
    () => deployPages(parseDeployArgs(["--project-name", "f-motion"]), (...args) => calls.push(args), "/repo", {}),
    /VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY/
  );
  assert.deepEqual(calls, []);
  assert.throws(() => assertHostedWebEnvironment({ ...hostedEnv, VITE_ALLOW_DEMO_AUTH: "1" }), /must stay unset/);
  assert.throws(
    () => assertHostedWebEnvironment({
      ...hostedEnv,
      VITE_SUPABASE_URL: "https://hsasubgxsomjvwdlbexg.supabase.co"
    }),
    /not the partner host project/
  );
});

test("deployment requires an explicit project name", () => {
  assert.throws(() => parseDeployArgs([]), /--project-name/);
  assert.throws(() => parseDeployArgs(["--project-name", "-unsafe"]), /--project-name/);
  assert.throws(() => parseDeployArgs(["--account-id", "secret"]), /Unknown argument/);
});

test("pages workflow skips instead of failing when hosted secrets are unset", async () => {
  const yml = await readFile(new URL("../../.github/workflows/deploy-pages.yml", import.meta.url), "utf8");
  assert.match(yml, /Skipping deploy/);
  assert.match(yml, /steps\.creds\.outputs\.skip != 'true'/);
});

test("ci android setup does not install the removed SDK tools package", async () => {
  const yml = await readFile(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8");
  assert.match(yml, /android-actions\/setup-android@v4/);
  assert.match(yml, /packages:\s*""/);
  assert.doesNotMatch(yml, /android-actions\/setup-android@v3/);
});

test("ci pulls MinIO from Chainguard, not Docker Hub or Quay", async () => {
  const yml = await readFile(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8");
  assert.match(yml, /cgr\.dev\/chainguard\/minio/);
  assert.match(yml, /cgr\.dev\/chainguard\/minio-client/);
  assert.doesNotMatch(yml, /(?:^|\s)minio\/minio/);
  assert.doesNotMatch(yml, /quay\.io\/minio/);
});
