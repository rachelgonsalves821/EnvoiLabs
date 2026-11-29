"use client";

import { StudyTrackingResponseSchema } from "@envoi-labs/contracts";
import { Chip } from "@envoi-labs/ui";
import { useEffect, useState } from "react";
import { stateLabels, trackingCopy as copy } from "./copy";
import { currentFictionalReceipt, fictionalRefundLabel } from "./fictional-refund-label";
import { StudyTranscriptsPanel } from "./study-transcripts-panel";
import styles from "./tracking.module.css";

type Tracking = ReturnType<typeof StudyTrackingResponseSchema.parse>;
const utcFinish = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

export function StudyTrackingPanel({ initial, targetCompletes, fictionalPayment }: {
  initial: Tracking; targetCompletes: number; fictionalPayment: boolean;
}) {
  const [snapshot, setSnapshot] = useState<Tracking | null>(initial);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [currentPayment, setCurrentPayment] = useState(false);
  const [refundLabel, setRefundLabel] = useState<string | null>(null);
  const { studyId } = initial;

  useEffect(() => {
    const lifetime = new AbortController();
    let reading = false;
    let accessEnded = false;
    async function refresh() {
      if (document.hidden || reading || accessEnded) return;
      reading = true;
      try {
        const response = await fetch(`/api/researcher/studies/${studyId}/tracking`, {
          signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(10_000)]),
        });
        if (response.status === 403 || response.status === 404) {
          accessEnded = true;
          setSnapshot(null);
          return;
        }
        if (!response.ok) throw new Error("Tracking refresh failed");
        const tracking = StudyTrackingResponseSchema.safeParse(await response.json());
        if (!tracking.success || tracking.data.studyId !== studyId) throw new Error("Tracking refresh was invalid");
        if (!lifetime.signal.aborted) {
          setSnapshot(tracking.data);
          setRefreshFailed(false);
        }
      } catch {
        if (!lifetime.signal.aborted) setRefreshFailed(true);
      } finally {
        reading = false;
      }
    }

    const interval = window.setInterval(() => { void refresh(); }, 5_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      lifetime.abort();
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [studyId]);

  useEffect(() => {
    if (!fictionalPayment) return;
    const lifetime = new AbortController();
    let reading = false;
    async function refreshRefund() {
      if (document.hidden || reading) return;
      reading = true;
      try {
        const response = await fetch(`/api/researcher/studies/${studyId}/receipt`, {
          cache: "no-store", credentials: "same-origin", redirect: "error",
          signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(10_000)]),
        });
        const directives = response.headers.get("cache-control")?.toLowerCase().split(",")
          .map((item) => item.trim()) ?? [];
        const verified = response.ok && directives.includes("private")
          && directives.includes("no-store")
          ? await response.json() as unknown : null;
        if (!lifetime.signal.aborted) {
          setCurrentPayment(currentFictionalReceipt(verified, studyId));
          setRefundLabel(fictionalRefundLabel(verified, studyId));
        }
      } catch {
        if (!lifetime.signal.aborted) {
          setCurrentPayment(false);
          setRefundLabel(null);
        }
      } finally { reading = false; }
    }
    void refreshRefund();
    const interval = window.setInterval(() => { void refreshRefund(); }, 5_000);
    document.addEventListener("visibilitychange", refreshRefund);
    return () => {
      lifetime.abort();
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refreshRefund);
    };
  }, [fictionalPayment, studyId]);

  if (!snapshot) return <p role="status">{copy.accessEnded}</p>;
  return (
    <>
      <section className={styles.panel} aria-labelledby="tracking-heading">
        <div className={styles.heading}>
          <h2 id="tracking-heading">{copy.title}</h2>
          <Chip tone={snapshot.state === "fielding" ? "tide" : "neutral"}>{stateLabels[snapshot.state]}</Chip>
          {fictionalPayment && currentPayment && <p data-testid="gate5-simulated-payment-inline"
            className={styles.simulatedMoney}>
            Fictional product test · Payment simulated. No card charged.
          </p>}
          {fictionalPayment && currentPayment && refundLabel && <p data-testid="gate3-fictional-refund-inline"
            className={styles.simulatedMoney} role="status">{refundLabel}</p>}
        </div>
        <p className={styles.progress} aria-live="polite">
          <strong>{snapshot.completed} of {targetCompletes}</strong> {copy.completes}
        </p>
        <dl className={styles.counts}>
          {copy.counts.map(([key, label]) => (
            <div key={key}><dt>{label}</dt><dd>{snapshot[key]}</dd></div>
          ))}
        </dl>
        {snapshot.projectedFinish && (
          <p>{copy.estimatedFinish} <time dateTime={snapshot.projectedFinish}>{utcFinish.format(new Date(snapshot.projectedFinish))} UTC</time></p>
        )}
        {refreshFailed && <p role="status" className={styles.status}>{copy.refreshFailed}</p>}
      </section>
      <StudyTranscriptsPanel key={studyId} studyId={studyId} />
    </>
  );
}
