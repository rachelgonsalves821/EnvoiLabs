import assert from "node:assert/strict";
import { test } from "node:test";
import { canApplySessionStart, shouldStartSession } from
  "../../apps/web/app/(respondent)/r/interviews/[inviteId]/session-start-visibility.ts";

test("an initially hidden interview waits for a visible transition", () => {
  assert.equal(shouldStartSession("hidden"), false);
  assert.equal(shouldStartSession("visible"), true);
  const signal = new AbortController().signal;
  assert.equal(canApplySessionStart(signal, "visible", 1, 1), true);
});

test("a held response cannot reopen the question after hiding and returning", () => {
  const signal = new AbortController().signal;
  assert.equal(canApplySessionStart(signal, "hidden", 0, 1), false);
  assert.equal(canApplySessionStart(signal, "visible", 0, 2), false);
  const aborted = new AbortController();
  aborted.abort();
  assert.equal(canApplySessionStart(aborted.signal, "visible", 2, 2), false);
  assert.equal(canApplySessionStart(signal, "visible", 2, 2), true);
});

test("an earlier visible request settling after hide and return stays stale", async () => {
  let visibility = "hidden";
  let generation = 0;
  assert.equal(shouldStartSession(visibility), false);
  visibility = "visible";
  generation += 1;
  assert.equal(shouldStartSession(visibility), true);
  const prior = new AbortController();
  const startedGeneration = generation;
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const applied = held.then(() => canApplySessionStart(prior.signal, visibility,
    startedGeneration, generation));

  visibility = "hidden";
  generation += 1;
  prior.abort();
  visibility = "visible";
  generation += 1;
  release();
  assert.equal(await applied, false);
  const fresh = new AbortController();
  assert.equal(canApplySessionStart(fresh.signal, visibility, generation, generation), true);
});
