import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { createIt35LocalAuthority } from "./it35-local-authority.mjs";

// Only the disposable stack owner runs this after seeding the private manifest.
// No manifest field or cookie is printed, even when an authority fails.
async function main() {
  const repo = resolve(import.meta.dirname, "../../../..");
  const env = process.env;
  const build = join(repo, "apps", "web", ".next");
  if (env.ENVOI_IT35_LOCAL !== "1" ||
      !/^[0-9a-f]{40}$/iu.test(env.ENVOI_IT35_SOURCE_SHA ?? "") ||
      !env.ENVOI_IT35_BUILD_ID ||
      execFileSync("git", ["-C", repo, "rev-parse", "HEAD"], {
        encoding: "utf8", timeout: 5_000, windowsHide: true,
      }).trim() !== env.ENVOI_IT35_SOURCE_SHA ||
      execFileSync("git", ["-C", repo, "status", "--porcelain",
        "--untracked-files=no"], { encoding: "utf8", timeout: 5_000,
        windowsHide: true }).trim() ||
      readFileSync(join(build, "BUILD_ID"), "utf8").trim() !==
        env.ENVOI_IT35_BUILD_ID) return false;
  const receipt = JSON.parse(readFileSync(join(build,
    "gate5-marketplace-build-receipt.json"), "utf8"));
  const lockHash = createHash("sha256").update(readFileSync(join(repo,
    "pnpm-lock.yaml"))).digest("hex");
  if (receipt.sourceCommit !== env.ENVOI_IT35_SOURCE_SHA ||
      receipt.buildId !== env.ENVOI_IT35_BUILD_ID ||
      receipt.lockHash?.toLowerCase() !== lockHash ||
      receipt.clockEnabled !== false ||
      !/^static[/\\]chunks[/\\]app[/\\]\(respondent\)[/\\]r[/\\]interviews[/\\]\[inviteId\][/\\]page-[A-Za-z0-9_-]+\.js$/u
        .test(receipt.chunkPath ?? "")) return false;
  const staticRoot = realpathSync(join(build, "static"));
  const chunk = realpathSync(join(build, receipt.chunkPath));
  if (!chunk.startsWith(staticRoot + sep) ||
      createHash("sha256").update(readFileSync(chunk)).digest("hex") !==
        receipt.chunkHash?.toLowerCase()) return false;
  const authority = createIt35LocalAuthority(env);
  if (!authority) return false;
  const project = realpathSync(env.ENVOI_IT35_PROJECT_DIR);
  const manifest = realpathSync(env.ENVOI_IT35_RESPONDENTS);
  const samplerManifest = realpathSync(env.ENVOI_IT35_SAMPLER_MANIFEST);
  if (!manifest.startsWith(project + sep) ||
      manifest !== samplerManifest ||
      statSync(manifest).size > 2_000_000) return false;
  const gate3 = pathToFileURL(join(repo, "tools", "gate3",
    "it35-validate-fixture.mjs")).href;
  const { verifyIt35CookieOwnership } = await import(gate3);
  const rows = JSON.parse(readFileSync(manifest, "utf8"));
  return verifyIt35CookieOwnership(rows, authority) === true;
}

try {
  const verified = await main();
  process.stdout.write(`IT35_AUTHORITY_VERIFIED:${verified === true}\n`);
  if (!verified) process.exitCode = 1;
} catch {
  process.stdout.write("IT35_AUTHORITY_VERIFIED:false\n");
  process.exitCode = 1;
}
