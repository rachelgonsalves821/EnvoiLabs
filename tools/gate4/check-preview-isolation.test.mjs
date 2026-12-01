import assert from "node:assert/strict";
import { test } from "node:test";
import { checkPreviewIsolation } from "./check-preview-isolation.mjs";

const valid = {
  VERCEL_ENV: "preview",
  SUPABASE_URL: "https://fictional-new-preview.supabase.co",
  ENVOI_GATE5_ISOLATED_DATABASE_URL: "https://fictional-new-preview.supabase.co",
  ENVOI_GATE5_PRODUCTION_DATABASE_URL: "https://fictional-production.supabase.co",
  ENVOI_GATE5_PREVIEW_PROJECT_REF: "fictional-new-preview",
  ENVOI_GATE5_PRODUCTION_PROJECT_REF: "fictional-production",
  ENVOI_GATE5_ISOLATION_APPROVED: "true",
  ENVOI_GATE4_GATE0_PROJECT_REF: "fictional-gate0",
  ENVOI_GATE4_GATE1_PROJECT_REF: "fictional-gate1",
  ENVOI_GATE4_PREVIEW_STORAGE_PROJECT_REF: "fictional-new-preview",
};

test("accepts only a distinct exact fictional preview project", () => {
  assert.deepEqual(checkPreviewIsolation(valid), { ok: true, issues: [] });
});

test("rejects older, production and public Storage project matches", () => {
  for (const shared of [valid.ENVOI_GATE4_GATE0_PROJECT_REF,
    valid.ENVOI_GATE4_GATE1_PROJECT_REF, valid.ENVOI_GATE5_PRODUCTION_PROJECT_REF]) {
    const result = checkPreviewIsolation({ ...valid, SUPABASE_URL: `https://${shared}.supabase.co`,
      ENVOI_GATE5_ISOLATED_DATABASE_URL: `https://${shared}.supabase.co`,
      ENVOI_GATE5_PREVIEW_PROJECT_REF: shared,
      ENVOI_GATE4_PREVIEW_STORAGE_PROJECT_REF: shared });
    assert.equal(result.ok, false);
    assert.ok(result.issues.includes("shared_project"));
  }
});

test("fails closed on missing or inconsistent project evidence", () => {
  for (const changed of [
    { ENVOI_GATE4_GATE0_PROJECT_REF: undefined },
    { ENVOI_GATE4_PREVIEW_STORAGE_PROJECT_REF: "fictional-gate0" },
    { ENVOI_GATE5_ISOLATION_APPROVED: undefined },
    { VERCEL_ENV: "production" },
    { ENVOI_GATE5_PRODUCTION_DATABASE_URL: valid.SUPABASE_URL },
    { SUPABASE_URL: "http://127.0.0.1:54321" },
    { SUPABASE_URL: "https://fictional-new-preview.supabase.co/path" },
    { SUPABASE_SERVICE_ROLE_KEY: "must-not-be-in-config" },
  ]) assert.equal(checkPreviewIsolation({ ...valid, ...changed }).ok, false);
});
