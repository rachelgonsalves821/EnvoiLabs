import type { QualifiedAnswerWake } from "./gate1-qualified-answer-wake.mjs";

type AnswerJobStatus = Awaited<ReturnType<typeof import("@envoi-labs/ai").runGate1AnswerJob>>;

type TrustedRedactor = {
  redact: (text: string) => Promise<string>;
  policyDigest: string;
  qualificationDigest: string;
};

export function runConfiguredGate1AnswerJob(
  env: NodeJS.ProcessEnv,
  answerId?: string | null,
  redactor?: TrustedRedactor | null,
  wakeQualifiedAnswer?: QualifiedAnswerWake | null,
  deadline?: AbortSignal,
): Promise<AnswerJobStatus>;
