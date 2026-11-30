export type CheckoutReceipt = {
  studyId: string;
  quoteId: string;
  totalCents: number;
  currency: "usd";
  paymentStatus: "quoted" | "checkout_created" | "paid" | "failed" |
    "partially_refunded" | "refunded";
  simulationProvenance: "fictional" | "unverified";
};

export type CheckoutReceiptView = {
  studyId: string;
  quoteId: string;
  state: "loading" | "ready" | "unavailable";
  receipt: CheckoutReceipt | null;
};

export function currentReceiptView(view: CheckoutReceiptView, studyId: string,
  quoteId: string): Pick<CheckoutReceiptView, "state" | "receipt"> {
  return view.studyId === studyId && view.quoteId === quoteId
    ? view : { state: "loading", receipt: null };
}

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

export function parseCurrentCheckoutReceipt(value: unknown, studyId: string,
  quoteId: string): CheckoutReceipt | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const item = value as Record<string, unknown>;
  return item.studyId === studyId && item.quoteId === quoteId && uuid.test(quoteId)
    && typeof item.totalCents === "number" && Number.isSafeInteger(item.totalCents)
    && item.totalCents > 0 && item.currency === "usd"
    && ["quoted", "checkout_created", "paid", "failed", "partially_refunded", "refunded"].includes(item.paymentStatus as string)
    && (item.simulationProvenance === "fictional" || item.simulationProvenance === "unverified")
    ? item as CheckoutReceipt : null;
}

export async function readCurrentCheckoutReceipt(studyId: string, quoteId: string,
  request: typeof fetch = fetch): Promise<CheckoutReceipt | null> {
  const response = await request(`/api/researcher/studies/${studyId}/receipt`, {
    cache: "no-store", credentials: "same-origin", redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  const directives = response.headers.get("cache-control")?.toLowerCase().split(",")
    .map((item) => item.trim()) ?? [];
  if (!response.ok || !directives.includes("private") || !directives.includes("no-store")) return null;
  return parseCurrentCheckoutReceipt(await response.json(), studyId, quoteId);
}
