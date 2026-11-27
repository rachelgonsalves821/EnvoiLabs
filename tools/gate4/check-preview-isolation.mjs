import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const keys = new Set([
  "VERCEL_ENV", "SUPABASE_URL", "ENVOI_GATE5_ISOLATED_DATABASE_URL",
  "ENVOI_GATE5_PRODUCTION_DATABASE_URL", "ENVOI_GATE5_PREVIEW_PROJECT_REF",
  "ENVOI_GATE5_PRODUCTION_PROJECT_REF", "ENVOI_GATE5_ISOLATION_APPROVED",
  "ENVOI_GATE4_GATE0_PROJECT_REF", "ENVOI_GATE4_GATE1_PROJECT_REF",
  "ENVOI_GATE4_PREVIEW_STORAGE_PROJECT_REF",
]);
const refPattern = /^[a-z0-9-]{8,}$/;

function projectRef(value) {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port
      || url.pathname !== "/" || url.search || url.hash
      || url.origin !== value.replace(/\/$/, "")) return null;
    return /^([a-z0-9-]{8,})\.supabase\.co$/.exec(url.hostname)?.[1] ?? null;
  } catch { return null; }
}

/** Non-secret preflight only. It does not authenticate keys or inspect live Storage. */
export function checkPreviewIsolation(input) {
  if (!input || typeof input !== "object" || Array.isArray(input))
    return { ok: false, issues: ["invalid_input"] };
  const issues = [];
  if (Object.keys(input).some((key) => !keys.has(key))) issues.push("unexpected_field");
  if (input.VERCEL_ENV !== "preview") issues.push("not_preview");
  if (input.ENVOI_GATE5_ISOLATION_APPROVED !== "true") issues.push("not_approved");
  const actual = projectRef(input.SUPABASE_URL);
  const declared = projectRef(input.ENVOI_GATE5_ISOLATED_DATABASE_URL);
  const production = projectRef(input.ENVOI_GATE5_PRODUCTION_DATABASE_URL);
  if (!actual || !declared || !production) issues.push("invalid_project_url");
  if (!actual || actual !== declared || actual !== input.ENVOI_GATE5_PREVIEW_PROJECT_REF)
    issues.push("preview_mismatch");
  if (!production || production !== input.ENVOI_GATE5_PRODUCTION_PROJECT_REF)
    issues.push("production_mismatch");
  for (const key of ["ENVOI_GATE4_GATE0_PROJECT_REF", "ENVOI_GATE4_GATE1_PROJECT_REF",
    "ENVOI_GATE4_PREVIEW_STORAGE_PROJECT_REF"]) {
    if (typeof input[key] !== "string" || !refPattern.test(input[key]))
      issues.push("missing_comparison_ref");
  }
  if (actual && [production, input.ENVOI_GATE4_GATE0_PROJECT_REF,
    input.ENVOI_GATE4_GATE1_PROJECT_REF].includes(actual)) issues.push("shared_project");
  if (!actual || input.ENVOI_GATE4_PREVIEW_STORAGE_PROJECT_REF !== actual)
    issues.push("storage_project_mismatch");
  return { ok: issues.length === 0, issues: [...new Set(issues)] };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  try {
    if (process.argv.length !== 4 || process.argv[2] !== "--config")
      throw new Error("usage");
    const input = JSON.parse(readFileSync(resolve(process.argv[3]), "utf8"));
    const result = checkPreviewIsolation(input);
    console.log(JSON.stringify(result));
    if (!result.ok) process.exitCode = 1;
  } catch {
    console.log(JSON.stringify({ ok: false, issues: ["invalid_config"] }));
    process.exitCode = 2;
  }
}
