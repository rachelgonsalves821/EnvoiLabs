import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const previewRef = "qmbmyqistkgbkanizmaz";
const gate01Ref = "ndanhlqodsgfipwrulji";
const fields = new Set(["vercelEnvironment", "previewSupabaseUrl",
  "authProjectRef", "databaseProjectRef", "storageProjectRef",
  "gate01ProjectRef", "productionProjectRef"]);
const refPattern = /^[a-z0-9]{20}$/u;

/** Non-secret target comparison; dashboard/key provenance must be checked separately. */
export function checkPreviewTarget(input) {
  if (!input || typeof input !== "object" || Array.isArray(input))
    return { ok: false, issues: ["invalid_input"] };
  const issues = [];
  if (Object.keys(input).some((field) => !fields.has(field)))
    issues.push("unexpected_field");
  if (input.vercelEnvironment !== "preview") issues.push("not_preview");
  if (input.previewSupabaseUrl !== `https://${previewRef}.supabase.co`)
    issues.push("wrong_preview_project");
  if (input.authProjectRef !== previewRef)
    issues.push("wrong_auth_project");
  if (input.databaseProjectRef !== previewRef)
    issues.push("wrong_database_project");
  if (input.storageProjectRef !== previewRef)
    issues.push("wrong_storage_project");
  if (input.gate01ProjectRef !== gate01Ref)
    issues.push("wrong_gate01_comparison");
  if (!refPattern.test(input.productionProjectRef ?? "") ||
      input.productionProjectRef === previewRef ||
      input.productionProjectRef === gate01Ref)
    issues.push("invalid_production_comparison");
  return { ok: issues.length === 0, issues };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 4 || process.argv[2] !== "--config")
      throw new Error("usage");
    const result = checkPreviewTarget(JSON.parse(readFileSync(resolve(process.argv[3]),
      "utf8")));
    console.log(JSON.stringify(result));
    if (!result.ok) process.exitCode = 1;
  } catch {
    console.log(JSON.stringify({ ok: false, issues: ["invalid_config"] }));
    process.exitCode = 2;
  }
}
