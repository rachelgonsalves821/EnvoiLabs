const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export const savedAnswerEvent = "envoi/gate1.answer-saved";

export function gate1SavedAnswerEvent(answerId: string) {
  if (!uuid.test(answerId)) return null;
  return { id: `gate1-answer-saved:${answerId}`,
    name: savedAnswerEvent, data: { answerId } } as const;
}

export async function scheduleGate1SavedAnswer(answerId: string,
  send: (event: NonNullable<ReturnType<typeof gate1SavedAnswerEvent>>,
    signal: AbortSignal) => Promise<unknown>, budgetMs = 500) {
  const event = gate1SavedAnswerEvent(answerId);
  if (!event) return "ineligible" as const;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), budgetMs);
  try {
    return await Promise.race([
      send(event, controller.signal).then(() => "sent" as const),
      new Promise<"unavailable">((resolve) => controller.signal.addEventListener(
        "abort", () => resolve("unavailable"), { once: true })),
    ]);
  } catch { return "unavailable" as const; }
  finally { clearTimeout(timeout); controller.abort(); }
}
