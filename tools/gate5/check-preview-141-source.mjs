import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";

// Source-only preflight. This does not connect to Supabase or apply migrations.
const repo = resolve(import.meta.dirname, "../..");
const directory = resolve(repo, "packages/db/migrations");
const expectedManifest =
  "b326a0bdb5ee59eb7da4037df25d0aa4799d5c85887d29ac66af0729108a6cd1";
const required = ["071", "151", "189", "191", "195", "200", "207",
  "215", "220", "221", "223", "224", "225"];
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const filenames = readdirSync(directory).filter((name) => name.endsWith(".sql"))
  .sort((a, b) => a.localeCompare(b, "en"));
const migrationLines = filenames.map((name) =>
  `${name} ${sha(readFileSync(resolve(directory, name)))}`);
const manifestSha256 = sha(migrationLines.join("\n") + "\n");
const sourceCommit = execFileSync("git", ["rev-parse", "HEAD"], {
  cwd: repo, encoding: "utf8",
}).trim();
const dirty = execFileSync("git", ["status", "--porcelain", "--",
  "packages/db/migrations"], { cwd: repo, encoding: "utf8" }).trim();
const named = Object.fromEntries(required.map((id) => [id,
  filenames.filter((name) => name.startsWith(`202611240${id}00_`)).length]));
const interviewBucket = readFileSync(resolve(directory,
  "20261121222000_gate1_private_voice.sql"), "utf8");
const screeningBucket = readFileSync(resolve(directory,
  "20261124016500_gate2_screening_audio_reservations.sql"), "utf8");
const privateDeclarations =
  /values\s*\('gate1-interview-audio',\s*'gate1-interview-audio',\s*false,/u
    .test(interviewBucket) &&
  /values\s*\('gate2-screening-audio',\s*'gate2-screening-audio',\s*false,/u
    .test(screeningBucket);
const ok = filenames.length === 141 && manifestSha256 === expectedManifest &&
  !dirty && Object.values(named).every((count) => count === 1) &&
  privateDeclarations;
console.log(JSON.stringify({ ok, sourceCommit, migrationCount: filenames.length,
  manifestSha256, named, privateBucketDeclarations: privateDeclarations,
  sourceClean: !dirty }));
if (!ok) process.exitCode = 1;
