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
