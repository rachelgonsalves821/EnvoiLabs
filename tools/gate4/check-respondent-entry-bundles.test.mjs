import assert from "node:assert/strict";
import test from "node:test";
import { decodeChunkFiles } from "./check-respondent-entry-bundles.mjs";

test("decodes Next webpack client chunk pairs", () => {
  assert.deepEqual(decodeChunkFiles([
    "123", "static/chunks/shared.js", "456", "static/chunks/page.js",
  ]), ["static/chunks/shared.js", "static/chunks/page.js"]);
});

test("decodes Next Turbopack client chunk URLs", () => {
  assert.deepEqual(decodeChunkFiles([
    "/_next/static/chunks/shared.js", "/_next/static/chunks/page.js",
  ]), ["static/chunks/shared.js", "static/chunks/page.js"]);
});

test("rejects incomplete or mixed chunk layouts", () => {
  for (const chunks of [[], ["123"],
    ["123", "/_next/static/chunks/page.js"],
    ["/_next/static/chunks/shared.js", "456"]]) {
    assert.throws(() => decodeChunkFiles(chunks));
  }
});
