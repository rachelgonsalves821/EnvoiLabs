import "@envoi-labs/ui/styles.css";
import { requireResearcher } from "../../../server/auth/identity";
import { allowsTestLaunch } from "../../../server/studies/launch";
import { researcherCopy as copy } from "./copy";
import { StudyDraftForm } from "./study-draft-form";
import { ScopingPreview } from "./scoping-preview";
import { ScopingDraftChat } from "./scoping-draft-chat";
import { fictionalCheckoutAllowed } from "../../../server/gate5/fictional-checkout-guard";
import styles from "./researcher.module.css";

export default async function ResearcherPage() {
  await requireResearcher();

  return (
    <div className={styles.workspace}>
      <a className={styles.skip} href="#new-study">{copy.skip}</a>
      <nav className={styles.rail} aria-label={copy.navigation}>
        <span className={styles.brand}>{copy.brand}</span>
        <a href="/app" aria-current="page">{copy.title}</a>
      </nav>
      <main className={styles.main} id="new-study" tabIndex={-1}>
        <h1>{copy.title}</h1>
        <StudyDraftForm launchEnabled={allowsTestLaunch()}
          checkoutEnabled={process.env.ENVOI_GATE2_TEST_CHECKOUT_ENABLED === "true"
            && process.env.VERCEL_ENV !== "production"}
          fictionalCheckout={fictionalCheckoutAllowed()} />
        {process.env.NODE_ENV !== "production" && process.env.ENVOI_FICTIONAL_SCOPING_PREVIEW === "true"
          && <ScopingPreview />}
        {process.env.ENVOI_SCOPING_DRAFT_API_ENABLED === "true" && <ScopingDraftChat />}
      </main>
    </div>
  );
}
