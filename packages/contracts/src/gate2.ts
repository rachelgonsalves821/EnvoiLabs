import { z } from "zod";
import { CreateGate1StudyRequestSchema } from "./api.js";
import { cents, exampleDate, exampleId, exampleRow, id, positive, row, text, timestamp, withExample } from "./contract.js";

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const exampleDigest = "a".repeat(64);

export const CreateMarketplaceStudyRequestSchema = withExample(
  CreateGate1StudyRequestSchema.safeExtend({
    targetCompletes: z.int().min(10),
    coreQuestions: z.array(text).min(4).max(10),
    decision: text,
    hypotheses: z.array(text).min(1).max(5),
  }), { title: "Meal decisions", targetCompletes: 10,
    decision: "What makes a meal choice feel easy?",
    hypotheses: ["A clear choice reduces hesitation."],
    criteria: [{ kind: "must", text: "Orders delivery" },
      { kind: "exclude", text: "Works for app" }],
    coreQuestions: ["What did you choose?", "Why that option?",
      "What happened next?", "What mattered most?", "Would you repeat it?"],
  });

export const ApproveMarketplaceScopeRequestSchema = withExample(z.strictObject({
  briefVersion: z.int().positive(),
  guideDigest: digest,
  criteriaDigest: digest,
  deadlineAt: timestamp,
}), { briefVersion: 1, guideDigest: exampleDigest,
  criteriaDigest: exampleDigest, deadlineAt: exampleDate });

export const MarketplaceScopeDraftSchema = withExample(z.strictObject({
  studyId: id,
  state: z.string(),
  briefVersion: z.int().positive().nullable(),
  guideDigest: digest.nullable(),
  criteriaDigest: digest,
  targetCompletes: z.int().positive(),
  coreQuestionCount: z.int().nonnegative(),
  coreQuestions: z.array(z.string()),
  decision: text,
  hypotheses: z.array(text).min(1).max(5),
  criteria: z.array(z.strictObject({ kind: z.string(), text: z.string(),
    attributeKey: z.string(), operator: z.string(), value: z.json() })),
  lengthMinutes: z.int().positive(),
  deadlineAt: timestamp.nullable(),
}), { studyId: exampleId, state: "draft", briefVersion: 1,
  guideDigest: exampleDigest, criteriaDigest: exampleDigest,
  targetCompletes: 10, coreQuestionCount: 4,
  coreQuestions: ["First?", "Second?", "Third?", "Fourth?"],
  decision: "What makes the decision easier?",
  hypotheses: ["A clear choice reduces hesitation."],
  criteria: [{ kind: "must", text: "Currently a student",
    attributeKey: "student", operator: "eq", value: true }],
  lengthMinutes: 15, deadlineAt: null });

export const MarketplaceFeasibilitySchema = withExample(z.strictObject({
  studyId: id,
  eligibleProfileCount: z.int().nonnegative(),
  history: z.strictObject({ offered: z.int().nonnegative(),
    accepted: z.int().nonnegative(), completed: z.int().nonnegative() }),
  projectedCompletes: z.int().nonnegative().nullable(),
  fillHours: z.null(),
  basis: z.enum(["insufficient_history", "observed_rates"]),
  asOf: timestamp,
}).superRefine((result, ctx) => {
  if (result.history.accepted > result.history.offered ||
    result.history.completed > result.history.accepted ||
    (result.projectedCompletes !== null && result.projectedCompletes > result.eligibleProfileCount) ||
    (result.basis === "insufficient_history" && result.projectedCompletes !== null) ||
    (result.basis === "observed_rates" &&
      (result.history.offered < 30 || result.history.accepted < 10 || result.projectedCompletes === null))) {
    ctx.addIssue({ code: "custom", message: "Feasibility evidence is inconsistent." });
  }
}), { studyId: exampleId, eligibleProfileCount: 1,
  history: { offered: 1, accepted: 1, completed: 1 },
  projectedCompletes: null, fillHours: null, basis: "insufficient_history",
  asOf: exampleDate });

/** Additive quote version. V1 remains readable until its consumers migrate. */
export const QuoteV2Schema = withExample(z.strictObject({
  ...row,
  studyId: id,
  briefVersion: positive,
  guideDigest: digest,
  pricingConfigId: id,
  pricingConfigVersion: positive,
  currency: z.literal("usd"),
  totalCents: cents,
  incentiveCentsPerComplete: cents,
  lineItems: z.array(z.strictObject({
    label: z.literal("Core questions"),
    coreQuestionCount: positive.min(4).max(10),
    respondentCount: positive,
    unitPriceCents: positive,
    amountCents: cents,
  })).length(1),
  feasibility: z.strictObject({ expectedCompletes: z.int().nonnegative(), hours: positive }),
}).superRefine((quote, ctx) => {
  const line = quote.lineItems[0];
  if (line && (line.coreQuestionCount * line.respondentCount * line.unitPriceCents !== quote.totalCents ||
    line.amountCents !== quote.totalCents)) {
    ctx.addIssue({ code: "custom", message: "Quote amount must match its line item.", path: ["totalCents"] });
  }
}), {
  ...exampleRow, studyId: exampleId, briefVersion: 1, guideDigest: exampleDigest,
  pricingConfigId: exampleId, pricingConfigVersion: 1, currency: "usd", totalCents: 500,
  incentiveCentsPerComplete: 200,
  lineItems: [{ label: "Core questions", coreQuestionCount: 5, respondentCount: 1,
    unitPriceCents: 100, amountCents: 500 }],
  feasibility: { expectedCompletes: 1, hours: 24 },
});

/** Additive marketplace quote; V2 stays readable for frozen earlier drafts. */
export const QuoteV3Schema = withExample(QuoteV2Schema.superRefine((quote, ctx) => {
  const line = quote.lineItems[0];
  if (!line || line.respondentCount < 10) ctx.addIssue({ code: "custom",
    message: "Marketplace quotes need at least ten respondents.",
    path: ["lineItems", 0, "respondentCount"] });
  if (line && line.unitPriceCents !== 200) ctx.addIssue({ code: "custom",
    message: "Current marketplace price is two dollars per core question.",
    path: ["lineItems", 0, "unitPriceCents"] });
  if (line && quote.incentiveCentsPerComplete !== line.coreQuestionCount * 100)
    ctx.addIssue({ code: "custom",
      message: "Reward is one dollar per answered core question.",
      path: ["incentiveCentsPerComplete"] });
}), {
  ...exampleRow, studyId: exampleId, briefVersion: 1, guideDigest: exampleDigest,
  pricingConfigId: exampleId, pricingConfigVersion: 101, currency: "usd",
  totalCents: 10_000, incentiveCentsPerComplete: 500,
  lineItems: [{ label: "Core questions", coreQuestionCount: 5, respondentCount: 10,
    unitPriceCents: 200, amountCents: 10_000 }],
  feasibility: { expectedCompletes: 10, hours: 24 },
});

/** Current marketplace evidence is frozen with the quote without a fill-time promise. */
export const QuoteV4Schema = withExample(z.strictObject({
  ...QuoteV2Schema.shape,
  feasibility: MarketplaceFeasibilitySchema,
}).superRefine((quote, ctx) => {
  const line = quote.lineItems[0];
  if (line && (line.coreQuestionCount * line.respondentCount * line.unitPriceCents !== quote.totalCents ||
    line.amountCents !== quote.totalCents)) ctx.addIssue({ code: "custom",
    message: "Quote amount must match its line item.", path: ["totalCents"] });
  if (!line || line.respondentCount < 10) ctx.addIssue({ code: "custom",
    message: "Marketplace quotes need at least ten respondents.",
    path: ["lineItems", 0, "respondentCount"] });
  if (line && line.unitPriceCents !== 200) ctx.addIssue({ code: "custom",
    message: "Current marketplace price is two dollars per core question.",
    path: ["lineItems", 0, "unitPriceCents"] });
  if (line && quote.incentiveCentsPerComplete !== line.coreQuestionCount * 100)
    ctx.addIssue({ code: "custom",
      message: "Reward is one dollar per answered core question.",
      path: ["incentiveCentsPerComplete"] });
  if (quote.feasibility.studyId !== quote.studyId) ctx.addIssue({ code: "custom",
    message: "Feasibility must be for this study.", path: ["feasibility", "studyId"] });
  if (line && quote.feasibility.projectedCompletes !== null &&
    quote.feasibility.projectedCompletes > line.respondentCount)
    ctx.addIssue({ code: "custom",
      message: "Projected completes cannot exceed purchased slots.",
      path: ["feasibility", "projectedCompletes"] });
}), {
  ...exampleRow, studyId: exampleId, briefVersion: 1, guideDigest: exampleDigest,
  pricingConfigId: exampleId, pricingConfigVersion: 101, currency: "usd",
  totalCents: 10_000, incentiveCentsPerComplete: 500,
  lineItems: [{ label: "Core questions", coreQuestionCount: 5, respondentCount: 10,
    unitPriceCents: 200, amountCents: 10_000 }],
  feasibility: { studyId: exampleId, eligibleProfileCount: 1,
    history: { offered: 1, accepted: 1, completed: 1 },
    projectedCompletes: null, fillHours: null, basis: "insufficient_history",
    asOf: exampleDate },
});

/** Payment identity is bound to one frozen quote and its pricing version. */
export const PaymentV2Schema = withExample(z.strictObject({
  ...row, studyId: id, quoteId: id, pricingConfigVersion: positive,
  currency: z.literal("usd"), amountCents: positive, refundedCents: cents,
  providerCheckoutId: text, status: z.enum(["pending", "paid", "refunded", "failed"]),
}).refine((payment) => payment.refundedCents <= payment.amountCents, { path: ["refundedCents"] }), {
  ...exampleRow, studyId: exampleId, quoteId: exampleId, pricingConfigVersion: 1,
  currency: "usd", amountCents: 500, refundedCents: 0,
  providerCheckoutId: "cs_test_1", status: "pending",
});

export const ScreeningRuleV1Schema = withExample(z.strictObject({
  id, studyId: id, criterionId: id, version: positive,
  criterionKind: z.enum(["must", "nice", "exclude"]),
  criterionText: text, timeframeText: text, question: text,
  approvedAt: timestamp,
}), { id: exampleId, studyId: exampleId, criterionId: exampleId, version: 1,
  criterionKind: "must", criterionText: "Ordered food after 10pm in the last 30 days",
  timeframeText: "last 30 days", question: "Did you order food after 10pm in the last 30 days?",
  approvedAt: exampleDate });

/** Model evidence stays private; the Platform rule determines qualification. */
export const ScreeningInterpretationV1Schema = withExample(z.strictObject({
  result: z.enum(["supported", "contradicted", "unclear"]),
  span: z.strictObject({ startChar: z.int().nonnegative(), endChar: positive }).nullable(),
}).superRefine(({ result, span }, ctx) => {
  if (result !== "unclear" && !span) ctx.addIssue({ code: "custom", message: "A decision needs a source span.", path: ["span"] });
  if (span && span.endChar <= span.startChar) ctx.addIssue({ code: "custom", message: "The span must be forward.", path: ["span", "endChar"] });
}), { result: "supported", span: { startChar: 0, endChar: 17 } });

export const ScreeningDecisionV1Schema = withExample(z.discriminatedUnion("action", [
  z.strictObject({ action: z.enum(["qualify", "screen_out"]), ruleId: id, ruleVersion: positive,
    confirmedFact: z.boolean() }),
  z.strictObject({ action: z.enum(["clarify", "review"]), ruleId: id, ruleVersion: positive,
    confirmedFact: z.null() }),
]), { action: "qualify", ruleId: exampleId, ruleVersion: 1, confirmedFact: true });

export type QuoteV2 = z.infer<typeof QuoteV2Schema>;
export type QuoteV3 = z.infer<typeof QuoteV3Schema>;
export type QuoteV4 = z.infer<typeof QuoteV4Schema>;
export type PaymentV2 = z.infer<typeof PaymentV2Schema>;
export type ScreeningRuleV1 = z.infer<typeof ScreeningRuleV1Schema>;
export type ScreeningInterpretationV1 = z.infer<typeof ScreeningInterpretationV1Schema>;
export type ScreeningDecisionV1 = z.infer<typeof ScreeningDecisionV1Schema>;
