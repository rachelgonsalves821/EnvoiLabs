import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { checkPreviewTarget } from "./check-preview-141-target.mjs";

const good = { vercelEnvironment: "preview",
  previewSupabaseUrl: "https://qmbmyqistkgbkanizmaz.supabase.co",
  authProjectRef: "qmbmyqistkgbkanizmaz",
  databaseProjectRef: "qmbmyqistkgbkanizmaz",
  storageProjectRef: "qmbmyqistkgbkanizmaz",
  gate01ProjectRef: "ndanhlqodsgfipwrulji",
  productionProjectRef: "abcdefghijklmnopqrst" };

describe("approved Gate 5 preview target", () => {
  it("admits only the separate reviewed project in a non-secret receipt", () => {
    assert.deepEqual(checkPreviewTarget(good), { ok: true, issues: [] });
  });
  it("refuses old or missing Auth/DB/Storage, shared production and wrong scope", () => {
    for (const change of [
      { previewSupabaseUrl: "https://ndanhlqodsgfipwrulji.supabase.co" },
      { authProjectRef: "ndanhlqodsgfipwrulji" },
      { databaseProjectRef: "ndanhlqodsgfipwrulji" },
      { authProjectRef: undefined },
      { databaseProjectRef: undefined },
      { storageProjectRef: "ndanhlqodsgfipwrulji" },
      { productionProjectRef: "qmbmyqistkgbkanizmaz" },
      { productionProjectRef: "ndanhlqodsgfipwrulji" },
      { vercelEnvironment: "production" },
      { serviceRoleKey: "must-not-be-in-this-file" },
    ]) assert.equal(checkPreviewTarget({ ...good, ...change }).ok, false);
  });
});
