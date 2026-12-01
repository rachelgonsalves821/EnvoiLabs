export const gate1QualifiedAnswerEvent: "envoi/gate1.answer-qualified";

export type QualifiedAnswerWake = (answerId: string, deadline?: AbortSignal) => Promise<"sent" | "ineligible" | "unavailable">;

type QualifiedAnswerEvent = {
  id: string;
  name: typeof gate1QualifiedAnswerEvent;
  data: { answerId: string };
};

export function createGate1QualifiedAnswerWake(options: {
  enabled?: boolean;
  checkCurrent?: (answerId: string, signal: AbortSignal) => Promise<boolean>;
  send?: (event: QualifiedAnswerEvent, signal: AbortSignal) => Promise<unknown>;
}): QualifiedAnswerWake | null;
