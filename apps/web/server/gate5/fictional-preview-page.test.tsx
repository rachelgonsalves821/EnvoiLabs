import { afterEach, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import RespondentEarningsPage from "../../app/(respondent)/r/earnings/page";
import StudyTrackingPage from "../../app/(researcher)/app/studies/[studyId]/page";
import { notFound } from "next/navigation";
import { fictionalMoneyLabelsEnabled } from "./fictional-preview";
import { readCurrentEarnings } from "../respondent/earnings";
import { readResearcherStudyTracking } from "../researcher/study-tracking";
import { sessionClient } from "../auth/supabase";
import { cookies } from "next/headers";

vi.mock("../auth/identity", () => ({ requireRespondent: vi.fn(async () => {}),
  requireResearcher: vi.fn(async () => {}) }));
vi.mock("../auth/supabase", () => ({ sessionClient: vi.fn() }));
vi.mock("../respondent/earnings", () => ({ readCurrentEarnings: vi.fn() }));
vi.mock("../researcher/study-tracking", () => ({ readResearcherStudyTracking: vi.fn(),
  readCurrentFictionalPaymentProvenance: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: vi.fn() }));
vi.mock("next/navigation", () => ({ notFound: vi.fn() }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it("does not read or render persisted synthetic money when preview mode is off", async () => {
  vi.stubEnv("VERCEL_ENV", "preview");
  vi.stubEnv("ENVOI_GATE2_EARNINGS_ENABLED", "true");
  vi.stubEnv("ENVOI_GATE5_FICTIONAL_WALKTHROUGH", "false");
  vi.stubEnv("ENVOI_GATE5_ISOLATION_APPROVED", "true");

  const markup = renderToStaticMarkup(await RespondentEarningsPage());
  expect(readCurrentEarnings).not.toHaveBeenCalled();
  expect(markup).toContain("Amounts and receipts are withheld");
  expect(markup).not.toContain("Delivered");
  expect(markup).not.toContain("Receipt");
  expect(markup).not.toContain("$");
});

it("withholds both financial pages after preview fictional mode is turned off", async () => {
  vi.stubEnv("VERCEL_ENV", "preview");
  vi.stubEnv("ENVOI_GATE2_EARNINGS_ENABLED", "true");
  vi.stubEnv("ENVOI_GATE5_ISOLATION_APPROVED", "true");
  vi.stubEnv("ENVOI_GATE5_FICTIONAL_WALKTHROUGH", "true");
  expect(fictionalMoneyLabelsEnabled()).toBe(true);

  vi.stubEnv("ENVOI_GATE5_FICTIONAL_WALKTHROUGH", "false");
  const earnings = renderToStaticMarkup(await RespondentEarningsPage());
  expect(earnings).toContain("Amounts and receipts are withheld");
  expect(earnings).not.toMatch(/Delivered|Receipt|\$\d/);
  expect(readCurrentEarnings).not.toHaveBeenCalled();

  vi.mocked(notFound).mockImplementation(() => { throw new Error("fictional tracking withheld"); });
  await expect(StudyTrackingPage({ params: Promise.resolve({
    studyId: "00000000-0000-4000-8000-000000000001",
  }) })).rejects.toThrow("fictional tracking withheld");
  expect(readResearcherStudyTracking).not.toHaveBeenCalled();
});

it("labels only source-marked fictional rows in a mixed Earnings snapshot", async () => {
  vi.stubEnv("ENVOI_GATE2_EARNINGS_ENABLED", "true");
  vi.mocked(cookies).mockResolvedValue({ getAll: () => [],
    get: () => undefined } as never);
  vi.mocked(sessionClient).mockReturnValue({} as never);
  vi.mocked(readCurrentEarnings).mockResolvedValue({
    currency: "usd", earnedCents: 200, deliveredCents: 0,
    containsFictionalMoney: true,
    sessions: [
      { sessionId: "fictional", studyId: "one", earnedCents: 100,
        payoutStatus: "pending", simulationProvenance: "fictional" },
      { sessionId: "unverified", studyId: "two", earnedCents: 100,
        payoutStatus: "pending", simulationProvenance: "unverified" },
    ], referral: { verifiedProfiles: 0, vestedBonusCents: 0,
      payoutStatus: "not_vested", payoutId: null, deliveredAt: null,
      simulationProvenance: "unverified" },
  });
  const markup = renderToStaticMarkup(await RespondentEarningsPage());
  const rows = markup.match(/<li[^>]*>.*?<\/li>/g) ?? [];
  expect(rows).toHaveLength(2);
  expect(rows[0]).toContain("Pending payout simulated");
  expect(rows[1]).not.toContain("Fictional product test");
  expect(markup).toContain("Includes fictional product test earnings");
});
