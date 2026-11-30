"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { readCurrentCheckoutReceipt, type CheckoutReceipt } from "./receipt";

export function CheckoutReturnStatus({ studyId, quoteId, returnKind }: {
  studyId: string; quoteId: string; returnKind: "returned" | "cancelled";
}) {
  const [receipt, setReceipt] = useState<CheckoutReceipt | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "unavailable">("loading");
  const refresh = useCallback(async () => {
    setState("loading");
    try {
      const current = await readCurrentCheckoutReceipt(studyId, quoteId);
      setReceipt(current);
      setState(current ? "ready" : "unavailable");
    } catch {
      setReceipt(null);
      setState("unavailable");
    }
  }, [studyId, quoteId]);

  useEffect(() => { void refresh(); }, [refresh]);

  return <section aria-labelledby="checkout-return-heading">
    <h1 id="checkout-return-heading">TEST checkout status</h1>
    <p>{returnKind === "cancelled" ? "You left TEST checkout." : "You returned from TEST checkout."}
      {" The return link does not confirm payment."}</p>
    {state === "loading" && <p role="status">Reading the current private receipt…</p>}
    {state === "unavailable" && <p role="status">The current receipt is unavailable. No payment is confirmed here.</p>}
    {state === "ready" && receipt && <>
      <p>Frozen quote: ${(receipt.totalCents / 100).toFixed(2)} USD.</p>
      <p role="status">Recorded payment status: {receipt.paymentStatus.replaceAll("_", " ")}.</p>
      {receipt.simulationProvenance === "fictional" &&
        <p>Fictional product test. No card was charged.</p>}
    </>}
    <button type="button" onClick={() => { void refresh(); }} disabled={state === "loading"}>
      Refresh current receipt
    </button>
    <p><Link href={`/app/studies/${studyId}`}>View study tracking</Link></p>
  </section>;
}
