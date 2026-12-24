import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";

const BRAND = new RegExp(String.fromCharCode(102, 111, 116, 105, 117, 109), "i");

test("apps/web/src user-facing sources do not name a specific host brand", async () => {
  const src = new URL("../src/", import.meta.url);
  const files = (await readdir(src, { recursive: true }))
    .filter((name) => /\.(?:tsx?|css)$/u.test(name))
    .sort();
  assert.ok(files.length > 0);
  for (const file of files) {
    const source = await readFile(new URL(file, src), "utf8");
    assert.doesNotMatch(
      source,
      BRAND,
      `${file} must not contain a specific host brand name in shipped studio source`
    );
  }
});