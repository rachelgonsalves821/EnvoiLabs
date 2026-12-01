/** Restricted erasure of private analyst artifacts. No model or browser data
 * may be used to assert the invalidation or to select rows for deletion. */
export interface ConfirmedAnalysisInvalidation {
  readonly deletionReceiptId: string;
  readonly studyId: string;
  readonly sourceVersion: string;
  readonly proposalId: string;
  readonly reviewerReceiptId: string;
  readonly outputReceiptId: string;
  readonly cause: "consent_withdrawal" | "source_requalification" | "source_deletion";
}

export interface PrivateAnalysisErasureTombstone {
  readonly deletionReceiptId: string;
  readonly studyId: string;
  readonly sourceVersion: string;
  readonly proposalId: string;
  readonly reviewerReceiptId: string;
  readonly outputReceiptId: string;
  readonly erasedAt: string;
  /** All content and content-derived digests must be absent. */
  readonly candidateJson: null;
  readonly frozenSnapshot: null;
  readonly draftJson: null;
  readonly screenedJson: null;
  readonly candidateDigest: null;
  readonly bindingDigest: null;
  readonly draftDigest: null;
  readonly screenedDigest: null;
}

export interface RestrictedPrivateAnalysisErasurePort {
  /** Gate 2's durable, server-confirmed withdrawal/re-redaction/deletion receipt. */
  readConfirmedInvalidation(deletionReceiptId: string): Promise<unknown>;
  /** A locked, one-time DB exception to otherwise immutable rows. */
  eraseForConfirmedInvalidation(target: ConfirmedAnalysisInvalidation): Promise<boolean>;
  readErasureTombstone(deletionReceiptId: string): Promise<unknown>;
  /** Restricted old-ID lookups; all must deny after erasure, including replay. */
  readOldSource(sourceVersion: string): Promise<unknown>;
  readOldProposal(proposalId: string): Promise<unknown>;
  readOldReviewerReceipt(reviewerReceiptId: string): Promise<unknown>;
  readOldOutputReceipt(outputReceiptId: string): Promise<unknown>;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ids = ["deletionReceiptId", "studyId", "sourceVersion", "proposalId",
  "reviewerReceiptId", "outputReceiptId"] as const;
const nullFields = ["candidateJson", "frozenSnapshot", "draftJson",
  "screenedJson", "candidateDigest", "bindingDigest", "draftDigest",
  "screenedDigest"] as const;
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

function parseInvalidation(value: unknown, receiptId: string):
  ConfirmedAnalysisInvalidation | null {
  if (!record(value) || Object.keys(value).sort().join(",") !==
    [...ids, "cause"].sort().join(",") || value.deletionReceiptId !== receiptId
    || ids.some((field) => !uuid.test(String(value[field])))
    || !["consent_withdrawal", "source_requalification", "source_deletion"]
      .includes(String(value.cause))) return null;
  return value as unknown as ConfirmedAnalysisInvalidation;
}

function tombstoneMatches(value: unknown, target: ConfirmedAnalysisInvalidation):
  value is PrivateAnalysisErasureTombstone {
  return record(value) && Object.keys(value).sort().join(",") ===
    [...ids, "erasedAt", ...nullFields].sort().join(",")
    && ids.every((field) => value[field] === target[field])
    && typeof value.erasedAt === "string"
    && !Number.isNaN(Date.parse(value.erasedAt))
    && nullFields.every((field) => value[field] === null);
}

/** Returns no private content. A failed or partial erasure is never success. */
export async function eraseInvalidatedPrivateAnalysis(
  port: RestrictedPrivateAnalysisErasurePort, deletionReceiptId: string,
): Promise<"erased" | "withheld"> {
  if (!uuid.test(deletionReceiptId)) return "withheld";
  try {
    const target = parseInvalidation(await port.readConfirmedInvalidation(
      deletionReceiptId), deletionReceiptId);
    if (!target || await port.eraseForConfirmedInvalidation(target) !== true)
      return "withheld";
    const [tombstone, source, proposal, review, output] = await Promise.all([
      port.readErasureTombstone(deletionReceiptId),
      port.readOldSource(target.sourceVersion),
      port.readOldProposal(target.proposalId),
      port.readOldReviewerReceipt(target.reviewerReceiptId),
      port.readOldOutputReceipt(target.outputReceiptId),
    ]);
    return tombstoneMatches(tombstone, target)
      && source === null && proposal === null && review === null
      && output === null ? "erased" : "withheld";
  } catch { return "withheld"; }
}
