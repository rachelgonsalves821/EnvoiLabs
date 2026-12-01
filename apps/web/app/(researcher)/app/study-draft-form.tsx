"use client";

import { ApproveMarketplaceScopeRequestSchema, CreateGate1StudyRequestSchema,
  CreateMarketplaceStudyRequestSchema,
  MarketplaceFeasibilitySchema, MarketplaceScopeDraftSchema,
  StudyMutationResponseSchema, type StudyMutationResponse } from "@envoi-labs/contracts";
import { gate1CriterionChoices } from "@envoi-labs/services/study-draft-criteria";
import { Button, Field } from "@envoi-labs/ui";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { researcherCopy as copy } from "./copy";
import styles from "./researcher.module.css";

const criterionNumbers = [1, 2];

type Checkout = { quoteId: string; totalCents: number; checkoutUrl: string;
  fictional: boolean };
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

export function StudyDraftForm({ launchEnabled, checkoutEnabled, fictionalCheckout = false }:
  { launchEnabled: boolean; checkoutEnabled: boolean; fictionalCheckout?: boolean }) {
  const [saved, setSaved] = useState<{ title: string; target: number;
    questionCount: number; study: StudyMutationResponse }>();
  const [questionCount, setQuestionCount] = useState(checkoutEnabled ? 5 : 4);
  const [hypothesisCount, setHypothesisCount] = useState(1);
  const questionNumbers = Array.from({ length: questionCount }, (_, index) => index + 1);
  const hypothesisNumbers = Array.from({ length: hypothesisCount }, (_, index) => index + 1);
  const [feasibility, setFeasibility] = useState<ReturnType<typeof MarketplaceFeasibilitySchema.parse>>();
  const [scopeDraft, setScopeDraft] = useState<ReturnType<typeof MarketplaceScopeDraftSchema.parse>>();
  const [deadlineInput, setDeadlineInput] = useState("");
  const [checkout, setCheckout] = useState<Checkout>();
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const attempt = useRef<{ body: string; id: string } | null>(null);
  const inFlight = useRef(false);
  const savedHeading = useRef<HTMLHeadingElement>(null);
  const savedStudyId = saved?.study.studyId;
  const savedStudyState = saved?.study.state;

  useEffect(() => {
    if (savedStudyId) savedHeading.current?.focus();
  }, [savedStudyId, savedStudyState]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    const form = new FormData(event.currentTarget);
    const draft = (checkoutEnabled ? CreateMarketplaceStudyRequestSchema :
      CreateGate1StudyRequestSchema).safeParse({
      title: form.get("title")?.toString().trim(),
      targetCompletes: Number(form.get("target")),
      criteria: criterionNumbers.map((number) => ({
        kind: form.get(`kind-${number}`),
        text: form.get(`criterion-${number}`),
      })),
      coreQuestions: questionNumbers.map((number) => form.get(`question-${number}`)?.toString().trim()),
      ...(checkoutEnabled ? {
        decision: form.get("decision")?.toString().trim(),
        hypotheses: hypothesisNumbers.map((number) =>
          form.get(`hypothesis-${number}`)?.toString().trim()),
      } : {}),
    });
    if (!draft.success || (checkoutEnabled && draft.data.targetCompletes < 10)
      || new Set(draft.data.criteria.map(({ text }) => text)).size !== criterionNumbers.length) {
      setError(checkoutEnabled ? copy.marketplaceInvalid : copy.invalid);
      return;
    }

    const body = JSON.stringify(draft.data);
    if (attempt.current?.body !== body) attempt.current = { body, id: crypto.randomUUID() };
    inFlight.current = true;
    setSaving(true);
    setError(undefined);
    try {
      const response = await fetch("/api/researcher/studies", {
        method: "POST", body,
        headers: { "content-type": "application/json", "idempotency-key": attempt.current.id },
        signal: AbortSignal.timeout(20_000),
      });
      if (response.status === 403) {
        setError(copy.signInAgain);
        return;
      }
      const result = response.status === 201 ? StudyMutationResponseSchema.safeParse(await response.json()) : null;
      if (!result?.success) {
        setError(copy.saveFailed);
        return;
      }
      setSaved({ title: draft.data.title, target: draft.data.targetCompletes,
        questionCount: draft.data.coreQuestions.length, study: result.data });
      setScopeDraft(undefined);
      setDeadlineInput("");
      setFeasibility(undefined);
      setCheckout(undefined);
      attempt.current = null;
    } catch {
      setError(copy.saveFailed);
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  async function launch() {
    if (!launchEnabled || !saved || inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setError(undefined);
    try {
      const response = await fetch("/api/researcher/studies/launch", {
        method: "POST",
        body: JSON.stringify({ studyId: saved.study.studyId, skip_payment: true }),
        headers: { "content-type": "application/json" },
        signal: AbortSignal.timeout(20_000),
      });
      if (response.status === 403) {
        setError(copy.signInAgain);
        return;
      }
      if (response.status === 409) {
        setError(copy.launchConflict);
        return;
      }
      const outcome = response.ok ? StudyMutationResponseSchema.safeParse(await response.json()) : null;
      if (!outcome?.success || outcome.data.studyId !== saved.study.studyId || outcome.data.state !== "fielding") {
        setError(copy.launchFailed);
        return;
      }
      setSaved({ ...saved, study: outcome.data });
    } catch {
      setError(copy.launchFailed);
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  async function checkFeasibility() {
    if (!checkoutEnabled || !saved || inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setError(undefined);
    setFeasibility(undefined);
    setCheckout(undefined);
    try {
      const response = await fetch(`/api/researcher/studies/${saved.study.studyId}/feasibility`,
        { cache: "no-store", signal: AbortSignal.timeout(20_000) });
      if (!response.ok) { setError(copy.feasibilityFailed); return; }
      const result = MarketplaceFeasibilitySchema.safeParse(await response.json());
      if (!result.success || result.data.studyId !== saved.study.studyId) {
        setError(copy.feasibilityFailed); return;
      }
      setFeasibility(result.data);
    } catch { setError(copy.feasibilityFailed); }
    finally { inFlight.current = false; setSaving(false); }
  }

  async function reviewScope() {
    if (!checkoutEnabled || !saved || inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setError(undefined);
    setScopeDraft(undefined);
    try {
      const response = await fetch(`/api/researcher/studies/${saved.study.studyId}/scope`,
        { cache: "no-store", signal: AbortSignal.timeout(20_000) });
      if (!response.ok) { setError(copy.scopeFailed); return; }
      const parsed = MarketplaceScopeDraftSchema.safeParse(await response.json());
      if (!parsed.success || parsed.data.studyId !== saved.study.studyId
        || parsed.data.state !== "draft"
        || parsed.data.targetCompletes !== saved.target
        || parsed.data.coreQuestionCount !== saved.questionCount
        || parsed.data.coreQuestions.length !== saved.questionCount
        || parsed.data.criteria.length < 1 || !parsed.data.briefVersion
        || !parsed.data.guideDigest) { setError(copy.scopeChanged); return; }
      setScopeDraft(parsed.data);
    } catch { setError(copy.scopeFailed); }
    finally { inFlight.current = false; setSaving(false); }
  }

  async function approveScope() {
    if (!checkoutEnabled || !saved || !scopeDraft || inFlight.current) return;
    const chosen = new Date(deadlineInput);
    if (!deadlineInput || !Number.isFinite(chosen.getTime())
      || chosen.getTime() <= Date.now()) { setError(copy.scopeDeadlineInvalid); return; }
    const request = ApproveMarketplaceScopeRequestSchema.safeParse({
      briefVersion: scopeDraft.briefVersion,
      guideDigest: scopeDraft.guideDigest,
      criteriaDigest: scopeDraft.criteriaDigest,
      deadlineAt: chosen.toISOString(),
    });
    if (!request.success) { setError(copy.scopeChanged); return; }
    inFlight.current = true;
    setSaving(true);
    setError(undefined);
    try {
      const response = await fetch(`/api/researcher/studies/${saved.study.studyId}/scope`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify(request.data), signal: AbortSignal.timeout(20_000),
      });
      if (response.status === 409) { setScopeDraft(undefined); setError(copy.scopeChanged); return; }
      if (response.status === 403) { setError(copy.signInAgain); return; }
      if (!response.ok) { setError(copy.scopeFailed); return; }
      const result = StudyMutationResponseSchema.safeParse(await response.json());
      if (!result.success || result.data.studyId !== saved.study.studyId
        || result.data.state !== "brief_ready") { setError(copy.scopeFailed); return; }
      setSaved({ ...saved, study: result.data });
      setScopeDraft(undefined);
      setFeasibility(undefined);
      setCheckout(undefined);
    } catch { setError(copy.scopeFailed); }
    finally { inFlight.current = false; setSaving(false); }
  }

  async function prepareCheckout() {
    if (!checkoutEnabled || !saved || !feasibility || inFlight.current
      || feasibility.eligibleProfileCount < saved.target
      || (feasibility.projectedCompletes !== null
        && feasibility.projectedCompletes < saved.target)) return;
    inFlight.current = true;
    setSaving(true);
    setError(undefined);
    try {
      const response = await fetch(`/api/researcher/studies/${saved.study.studyId}/checkout` +
        (fictionalCheckout ? "/fictional" : ""), {
        method: "POST", body: "{}", headers: { "content-type": "application/json" },
        signal: AbortSignal.timeout(20_000),
      });
      if (response.status === 409) { setError(copy.checkoutConflict); return; }
      if (!response.ok) { setError(copy.checkoutFailed); return; }
      const result: unknown = await response.json();
      if (!result || typeof result !== "object") { setError(copy.checkoutFailed); return; }
      const value = result as Record<string, unknown>;
      const url = typeof value.checkoutUrl === "string" ? new URL(value.checkoutUrl) : null;
      const frozenFeasibility = MarketplaceFeasibilitySchema.safeParse(value.feasibility);
      if (typeof value.quoteId !== "string" || !uuid.test(value.quoteId)
        || typeof value.totalCents !== "number" || !Number.isSafeInteger(value.totalCents)
        || value.totalCents <= 0
        || value.totalCents !== saved.questionCount * saved.target * 200
        || value.currency !== "usd" || !url ||
        (fictionalCheckout
          ? value.simulationProvenance !== "fictional" ||
            value.paymentLabel !== "Payment simulated · No card charged" ||
            url.origin !== window.location.origin ||
            url.pathname !== `/app/studies/${saved.study.studyId}/checkout-return` ||
            url.searchParams.get("quoteId") !== value.quoteId
          : value.simulationProvenance === "fictional" ||
            url.origin !== "https://checkout.stripe.com")
        || !frozenFeasibility.success || frozenFeasibility.data.studyId !== saved.study.studyId) {
        setError(copy.checkoutFailed); return;
      }
      setCheckout({ quoteId: value.quoteId, totalCents: Number(value.totalCents),
        checkoutUrl: url.href, fictional: fictionalCheckout });
    } catch { setError(copy.checkoutFailed); }
    finally { inFlight.current = false; setSaving(false); }
  }

  if (saved !== undefined) {
    const fielding = saved.study.state === "fielding";
    return (
      <section className={styles.saved} aria-labelledby="draft-created">
        <h2 id="draft-created" tabIndex={-1} ref={savedHeading}>
          {fielding ? copy.launched : copy.saved}
        </h2>
        <p>{saved.title}</p>
        {checkoutEnabled && !fielding && (
          <div className={styles.checkoutReview}>
            <p>{copy.checkoutTestOnly}</p>
            {scopeDraft && saved.study.state === "draft" && <div>
              <p>{copy.scopeReview}: {scopeDraft.targetCompletes} {copy.respondentsAtPrice},
                {` ${copy.tenMinuteInterview}`}</p>
              <p>{copy.scopeCriteria}</p>
              <ul>{scopeDraft.criteria.map((criterion, index) =>
                <li key={`${criterion.kind}-${index}`}>{criterion.kind}: {criterion.text}
                  <small>{` (${criterion.attributeKey} ${criterion.operator} ${JSON.stringify(criterion.value)})`}</small>
                </li>)}</ul>
              <p>{copy.scopeQuestions}</p>
              <ol>{scopeDraft.coreQuestions.map((question, index) =>
                <li key={index}>{question}</li>)}</ol>
              <p>{copy.scopeDecision}: {scopeDraft.decision}</p>
              <p>{copy.scopeHypotheses}</p>
              <ol>{scopeDraft.hypotheses.map((hypothesis, index) =>
                <li key={index}>{hypothesis}</li>)}</ol>
              <label htmlFor="scope-deadline">{copy.scopeDeadline}</label>
              <input id="scope-deadline" type="datetime-local" required
                value={deadlineInput} onChange={(event) => setDeadlineInput(event.target.value)} />
              <p>{copy.scopeDeadlineHint}</p>
            </div>}
            {saved.study.state === "brief_ready" && <p>{copy.scopeApproved}</p>}
            {feasibility && <p>{copy.eligibleProfiles}: {feasibility.eligibleProfileCount}.
              {feasibility.projectedCompletes === null
                ? ` ${copy.noFillEstimate}`
                : ` ${copy.projectedCompletes}: ${feasibility.projectedCompletes}.`}</p>}
            {checkout && <p>{copy.frozenQuote}: ${(checkout.totalCents / 100).toFixed(2)} USD.
              {checkout.fictional ? " Payment simulated · No card charged" : ` ${copy.noChargeYet}`}</p>}
            {checkout && <p>{saved.questionCount} {copy.coreQuestionsAtPrice}
              {` × ${saved.target} ${copy.respondentsAtPrice}`}</p>}
            {checkout && <a href={checkout.checkoutUrl} className={`ev-button ${styles.trackingLink}`}>
              {checkout.fictional ? "View simulated receipt" : copy.continueTestCheckout}
            </a>}
          </div>
        )}
        {error && <p role="alert" className={styles.error}>{error}</p>}
        <div className={styles.savedActions}>
          {checkoutEnabled && saved.study.state === "draft" && !scopeDraft &&
            <Button onClick={reviewScope} disabled={saving}>
              {saving ? copy.checking : copy.reviewScope}</Button>}
          {checkoutEnabled && saved.study.state === "draft" && scopeDraft &&
            <Button onClick={approveScope} disabled={saving || !deadlineInput}>
              {saving ? copy.approvingScope : copy.approveScope}</Button>}
          {checkoutEnabled && saved.study.state === "brief_ready" && !checkout && <>
            <Button onClick={checkFeasibility} disabled={saving}>
              {saving ? copy.checking : copy.checkFeasibility}</Button>
            {feasibility && <Button onClick={prepareCheckout} disabled={saving
              || feasibility.eligibleProfileCount < saved.target
              || (feasibility.projectedCompletes !== null
                && feasibility.projectedCompletes < saved.target)}>
              {saving ? copy.preparingCheckout : copy.prepareCheckout}</Button>}
          </>}
          {!checkoutEnabled && launchEnabled && saved.study.state === "draft" &&
            <Button onClick={launch} disabled={saving}>{saving ? copy.launching : copy.launch}</Button>}
          {fielding && (
            <Link href={`/app/studies/${saved.study.studyId}`} className={`ev-button ${styles.trackingLink}`}>
              {copy.viewTracking}
            </Link>
          )}
          <Button variant="secondary" disabled={saving} onClick={() => {
            setError(undefined); setSaved(undefined); setFeasibility(undefined);
            setScopeDraft(undefined); setDeadlineInput(""); setCheckout(undefined);
            setQuestionCount(checkoutEnabled ? 5 : 4);
            setHypothesisCount(1);
          }}>
            {copy.another}
          </Button>
        </div>
      </section>
    );
  }

  return (
    <form className={styles.form} onSubmit={submit}>
      <fieldset className={styles.draftFields} disabled={saving}>
        <div className={styles.details}>
          <Field id="title" name="title" label={copy.studyTitle} required />
          <Field id="target" name="target" type="number" min={checkoutEnabled ? 10 : 1} max={2147483647} required
            label={copy.target} hint={copy.targetHint} />
        </div>
        <fieldset className={styles.group} aria-describedby="criteria-hint">
          <legend>{copy.criteria}</legend>
          <p id="criteria-hint">{copy.criteriaHint}</p>
          {criterionNumbers.map((number) => (
            <div key={number} className={styles.criterion}>
              <div>
                <label htmlFor={`criterion-${number}`}>{copy.criterion} {number}</label>
                <select id={`criterion-${number}`} name={`criterion-${number}`} defaultValue="" required>
                  <option value="" disabled>{copy.chooseCriterion}</option>
                  {gate1CriterionChoices.map(({ text }) => <option key={text}>{text}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor={`kind-${number}`}>{copy.criterionKind} {number}</label>
                <select id={`kind-${number}`} name={`kind-${number}`} defaultValue={number === 1 ? "must" : "nice"}>
                  {Object.entries(copy.criterionKinds).map(([kind, label]) => (
                    <option key={kind} value={kind}>{label}</option>
                  ))}
                </select>
              </div>
            </div>
          ))}
        </fieldset>
        <fieldset className={styles.group} aria-describedby="guide-hint">
          <legend>{copy.guide}</legend>
          <p id="guide-hint">{checkoutEnabled ? copy.marketplaceGuideHint : copy.guideHint}</p>
          {questionNumbers.map((number) => (
            <Field key={number} id={`question-${number}`} name={`question-${number}`}
              label={`${copy.question} ${number}`} required />
          ))}
          {checkoutEnabled && <div className={styles.savedActions}>
            <Button type="button" variant="secondary" disabled={questionCount >= 10 || saving}
              onClick={() => setQuestionCount((count) => Math.min(10, count + 1))}>
              {copy.addQuestion}</Button>
            <Button type="button" variant="secondary" disabled={questionCount <= 4 || saving}
              onClick={() => setQuestionCount((count) => Math.max(4, count - 1))}>
              {copy.removeQuestion}</Button>
          </div>}
        </fieldset>
        {checkoutEnabled && <fieldset className={styles.group}>
          <legend>{copy.researchDecision}</legend>
          <p>{copy.researchDecisionHint}</p>
          <Field id="decision" name="decision" label={copy.decisionQuestion} required />
          {hypothesisNumbers.map((number) =>
            <Field key={number} id={`hypothesis-${number}`}
              name={`hypothesis-${number}`}
              label={`${copy.hypothesis} ${number}`} required />)}
          <div className={styles.savedActions}>
            <Button type="button" variant="secondary"
              disabled={hypothesisCount >= 5 || saving}
              onClick={() => setHypothesisCount((count) => Math.min(5, count + 1))}>
              {copy.addHypothesis}</Button>
            <Button type="button" variant="secondary"
              disabled={hypothesisCount <= 1 || saving}
              onClick={() => setHypothesisCount((count) => Math.max(1, count - 1))}>
              {copy.removeHypothesis}</Button>
          </div>
        </fieldset>}
        {error && <p role="alert" className={styles.error}>{error}</p>}
        <div><Button type="submit">{saving ? copy.saving : copy.save}</Button></div>
      </fieldset>
    </form>
  );
}
