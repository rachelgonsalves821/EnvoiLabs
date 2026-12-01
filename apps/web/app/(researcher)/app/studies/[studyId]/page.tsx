import "@envoi-labs/ui/styles.css";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireResearcher } from "../../../../../server/auth/identity";
import { previewFictionalMoneyWithheld } from "../../../../../server/gate5/fictional-preview";
import { readCurrentFictionalPaymentProvenance, readResearcherStudyTracking
} from "../../../../../server/researcher/study-tracking";
import workspace from "../../researcher.module.css";
import { trackingCopy as copy } from "./copy";
import { StudyTrackingPanel } from "./study-tracking-panel";
import { StudyReportMount } from "./study-report-mount";

export const metadata: Metadata = { title: "Study tracking and report | Envoi Labs" };

export default async function StudyTrackingPage({ params }: { params: Promise<{ studyId: string }> }) {
  await requireResearcher();
  if (previewFictionalMoneyWithheld()) notFound();
  const { studyId } = await params;
  const result = await readResearcherStudyTracking(studyId);
  if (result.status === 403 || result.status === 404) notFound();

  const available = result.status === 200;
  const fictionalPayment = available ?
    await readCurrentFictionalPaymentProvenance(studyId) : false;
  return (
    <div className={workspace.workspace}>
      <a className={workspace.skip} href="#study-tracking">{copy.skip}</a>
      <nav className={workspace.rail} aria-label={copy.navigation}>
        <span className={workspace.brand}>{copy.brand}</span>
        <a href="/app">{copy.newStudy}</a>
      </nav>
      <main className={workspace.main} id="study-tracking" tabIndex={-1}>
        <h1>{available ? result.title : copy.title}</h1>
        {available ? (
          <>
            <StudyTrackingPanel key={result.tracking.studyId} initial={result.tracking}
              targetCompletes={result.targetCompletes}
              fictionalPayment={fictionalPayment} />
            <StudyReportMount key={result.tracking.studyId} studyId={result.tracking.studyId} />
          </>
        ) : (
          <><p>{copy.unavailable}</p><a href={`/app/studies/${encodeURIComponent(studyId)}`}>{copy.retry}</a></>
        )}
      </main>
    </div>
  );
}
