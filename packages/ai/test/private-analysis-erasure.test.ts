import { describe, expect, it } from "vitest";
import { eraseInvalidatedPrivateAnalysis,
  type RestrictedPrivateAnalysisErasurePort } from "../src/private-analysis-erasure.js";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const target = { deletionReceiptId: id(1), studyId: id(2),
  sourceVersion: id(3), proposalId: id(4), reviewerReceiptId: id(5),
  outputReceiptId: id(6), cause: "consent_withdrawal" as const };
const tombstone = { deletionReceiptId: target.deletionReceiptId,
  studyId: target.studyId, sourceVersion: target.sourceVersion,
  proposalId: target.proposalId, reviewerReceiptId: target.reviewerReceiptId,
  outputReceiptId: target.outputReceiptId,
  erasedAt: "2026-11-27T12:00:00.000Z", candidateJson: null,
  frozenSnapshot: null, draftJson: null, screenedJson: null,
  candidateDigest: null, bindingDigest: null, draftDigest: null,
  screenedDigest: null };

function fakePort() {
  const privateText = "Fictional Private Name +1 555 000 1234";
  const state = { invalidation: target as unknown,
    tombstone: null as unknown, source: privateText as unknown,
    proposal: { draftJson: privateText } as unknown,
    review: { candidateJson: privateText } as unknown,
    output: { draftDigest: "a".repeat(64) } as unknown,
    erasures: 0 };
  const port: RestrictedPrivateAnalysisErasurePort = {
    readConfirmedInvalidation: async () => state.invalidation,
    eraseForConfirmedInvalidation: async (input) => {
      if (input.deletionReceiptId !== target.deletionReceiptId
        || input.proposalId !== target.proposalId) return false;
      state.erasures += 1;
      state.tombstone = tombstone;
      state.source = null;
      state.proposal = null;
      state.review = null;
      state.output = null;
      return true;
    },
    readErasureTombstone: async () => state.tombstone,
    readOldSource: async () => state.source,
    readOldProposal: async () => state.proposal,
    readOldReviewerReceipt: async () => state.review,
    readOldOutputReceipt: async () => state.output,
  };
  return { port, state, privateText };
}

describe("restricted private analysis erasure", () => {
  it.each(["consent_withdrawal", "source_requalification", "source_deletion"] as const)(
    "removes old source, proposal, review and digest receipt after %s", async (cause) => {
      const { port, state, privateText } = fakePort();
      state.invalidation = { ...target, cause };
      expect(await eraseInvalidatedPrivateAnalysis(port, target.deletionReceiptId))
        .toBe("erased");
      expect(await eraseInvalidatedPrivateAnalysis(port, target.deletionReceiptId))
        .toBe("erased"); // idempotent retry cannot restore old content
      expect(state.erasures).toBe(2);
      expect(JSON.stringify(state)).not.toContain(privateText);
      expect(JSON.stringify(state.tombstone)).not.toContain("a".repeat(64));
    });

  it("denies missing or caller-forged invalidation before erasure", async () => {
    const { port, state } = fakePort();
    state.invalidation = { ...target, deletionReceiptId: id(99) };
    expect(await eraseInvalidatedPrivateAnalysis(port, target.deletionReceiptId))
      .toBe("withheld");
    state.invalidation = null;
    expect(await eraseInvalidatedPrivateAnalysis(port, target.deletionReceiptId))
      .toBe("withheld");
    expect(state.erasures).toBe(0);
  });

  it("withholds if any old private content or content digest remains", async () => {
    const { port, state } = fakePort();
    const erase = port.eraseForConfirmedInvalidation;
    port.eraseForConfirmedInvalidation = async (input) => {
      await erase(input);
      state.review = { candidateJson: "fictional private review" };
      return true;
    };
    expect(await eraseInvalidatedPrivateAnalysis(port, target.deletionReceiptId))
      .toBe("withheld");
    state.review = null;
    state.tombstone = { ...tombstone, draftDigest: "a".repeat(64) };
    port.eraseForConfirmedInvalidation = async () => true;
    expect(await eraseInvalidatedPrivateAnalysis(port, target.deletionReceiptId))
      .toBe("withheld");
  });

  it("withholds if the old qualified source or proposal remains readable", async () => {
    const { port, state } = fakePort();
    const erase = port.eraseForConfirmedInvalidation;
    port.eraseForConfirmedInvalidation = async (input) => {
      await erase(input);
      state.source = "old redacted source";
      return true;
    };
    expect(await eraseInvalidatedPrivateAnalysis(port, target.deletionReceiptId))
      .toBe("withheld");
    state.source = null;
    state.proposal = { draftJson: "stale" };
    port.eraseForConfirmedInvalidation = async () => true;
    expect(await eraseInvalidatedPrivateAnalysis(port, target.deletionReceiptId))
      .toBe("withheld");
  });
});
