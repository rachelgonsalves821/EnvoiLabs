import type { AnalystMapReduceDraft } from "./analyst-map-reduce.js";
import type { ScreenedAnalystEvidence } from "./analyst-evidence-screen.js";
import { qualifiedAnalysisBindingKey,
  type FrozenQualifiedAnalysisSnapshot } from "./current-analysis-run.js";
import { qualifyPrivateAnalysisOutput,
  type PrivateAnalysisQualification } from "./private-analysis-qualification.js";
import { parseFrozenQualifiedAnalysisSnapshot } from "./qualified-analysis-reader.js";

export interface PrivateAnalysisAttestationPort {
  /** Restricted, current reviewed reader; never use a caller-supplied source. */
  readCurrent(studyId: string): Promise<FrozenQualifiedAnalysisSnapshot | null>;
  /** Independently approved policy for model-created text, including claims. */
  qualifyText(input: { readonly purpose: "ai_analysis";
    readonly policyDigest: string; readonly qualificationDigest: string;
    readonly text: string }): Promise<boolean>;
  /** Gate 2 validator-role RPC; exact JSON bytes are never logged. */
  attestExact(input: { readonly studyId: string; readonly reviewerReceiptId: string;
    readonly bindingDigest: string; readonly draftJson: string;
    readonly screenedJson: string }): Promise<string | null>;
}

export interface PrivateAnalysisAttestation {
  readonly scope: "restricted_private_output";
  readonly receiptId: string;
  readonly bindingDigest: string;
  readonly draftDigest: string;
  readonly screenedDigest: string;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const same = (left: unknown, right: unknown): boolean =>
  JSON.stringify(left) === JSON.stringify(right);

/** Validate exact source-keyed bytes before a separate private receipt. The
 * final Gate 2 sink must still re-check everything inside its write lock. */
export async function attestQualifiedPrivateAnalysisOutput(
  port: PrivateAnalysisAttestationPort,
  input: { readonly studyId: string; readonly quoteId: string;
    readonly reviewerReceiptId: string; readonly draft: AnalystMapReduceDraft;
    readonly screened: ScreenedAnalystEvidence;
    readonly qualification: PrivateAnalysisQualification },
): Promise<PrivateAnalysisAttestation | null> {
  try {
    if (!uuid.test(input.studyId) || !uuid.test(input.quoteId)
      || !uuid.test(input.reviewerReceiptId)) return null;
    const expected = {
      studyId: input.studyId, quoteId: input.quoteId,
      reviewerReceiptId: input.reviewerReceiptId };
    const raw = await port.readCurrent(input.studyId);
    const current = await parseFrozenQualifiedAnalysisSnapshot(raw, expected);
    if (!current) return null;
    const checked = await qualifyPrivateAnalysisOutput(current,
      input.draft, input.screened);
    if (!checked || !same(checked, input.qualification)
      || checked.draftJson !== JSON.stringify(input.draft)
      || checked.screenedJson !== JSON.stringify(input.screened)) return null;
    const firstSource = current.sources[0];
    if (!firstSource) return null;
    const texts = new Set<string>();
    const visit = (value: unknown): void => {
      if (typeof value === "string") texts.add(value);
      else if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === "object")
        Object.values(value).forEach(visit);
    };
    visit(input.draft.output);
    for (const text of texts) {
      if (await port.qualifyText({ purpose: "ai_analysis",
        policyDigest: firstSource.policyDigest,
        qualificationDigest: firstSource.qualificationDigest,
        text }) !== true) return null;
    }
    const key = await qualifiedAnalysisBindingKey(current, input.studyId);
    const before = await parseFrozenQualifiedAnalysisSnapshot(
      await port.readCurrent(input.studyId), expected);
    if (!key || await qualifiedAnalysisBindingKey(before, input.studyId) !== key)
      return null;
    const receiptId = await port.attestExact({ studyId: input.studyId,
      reviewerReceiptId: input.reviewerReceiptId,
      bindingDigest: checked.bindingDigest,
      draftJson: checked.draftJson, screenedJson: checked.screenedJson });
    const after = await parseFrozenQualifiedAnalysisSnapshot(
      await port.readCurrent(input.studyId), expected);
    if (!receiptId || !uuid.test(receiptId)
      || await qualifiedAnalysisBindingKey(after, input.studyId) !== key)
      return null;
    return { scope: "restricted_private_output", receiptId,
      bindingDigest: checked.bindingDigest, draftDigest: checked.draftDigest,
      screenedDigest: checked.screenedDigest };
  } catch { return null; }
}
