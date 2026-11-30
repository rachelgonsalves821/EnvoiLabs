"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { currentReceiptView, readCurrentCheckoutReceipt,
  type CheckoutReceiptView } from "./receipt";

export function CheckoutReturnStatus({ studyId, quoteId, returnKind }: {
  studyId: string; quoteId: string; returnKind: "returned" | "cancelled";
}) {
  const generation = useRef(0);
  const [result, setResult] = useState<CheckoutReceiptView>({
    studyId, quoteId, state: "loading", receipt: null });
  const current = currentReceiptView(result, studyId, quoteId);
  const refresh = useCallback(async () => {
    const request = ++generation.current;
    setResult({ studyId, quoteId, state: "loading", receipt: null });
    try {
      const receipt = await readCurrentCheckoutReceipt(studyId, quoteId);
      if (request === generation.current) setResult({ studyId, quoteId,
        state: receipt ? "ready" : "unavailable", receipt });
    } catch {
      if (request === generation.current) setResult({ studyId, quoteId,
        state: "unavailable", receipt: null });
    }
  }, [studyId, quoteId]);

  useEffect(() => {
    void refresh();
    return () => { generation.current++; };
  }, [refresh]);

  return <section aria-labelledby="checkout-return-heading">
    <h1 id="checkout-return-heading">TEST checkout status</h1>
    <p>{returnKind === "cancelled" ? "You left TEST checkout." : "You returned from TEST checkout."}
      {" The return link does not confirm payment."}</p>
    {current.state === "loading" && <p role="status">Reading the current private receipt…</p>}
    {current.state === "unavailable" && <p role="status">The current receipt is unavailable. No payment is confirmed here.</p>}
    {current.state === "ready" && current.receipt && <>
      <p>Frozen quote: ${(current.receipt.totalCents / 100).toFixed(2)} USD.</p>
      <p role="status">Recorded payment status: {current.receipt.paymentStatus.replaceAll("_", " ")}.</p>
      {current.receipt.simulationProvenance === "fictional" &&
        <p>Fictional product test. No card was charged.</p>}
    </>}
    <button type="button" onClick={() => { void refresh(); }}>
      Refresh current receipt
    </button>
    <p><Link href={`/app/studies/${studyId}`}>View study tracking</Link></p>
  </section>;
}
