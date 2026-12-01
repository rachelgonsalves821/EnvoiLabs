import { expect, test } from "@playwright/test";
import { localService, loopbackOrigin } from "./support/disposable-auth";

const answerId = "a9fa0000-0000-4000-8000-000000000004";
const offerId = "a9fa0000-0000-4000-8000-000000000002";

test.describe("Gate 2 registered fictional screening timer", () => {
  test.skip(process.env.ENVOI_TEST_LOCAL_SUPABASE !== "1" ||
    process.env.ENVOI_GATE2_SCREENING_REGISTERED !== "1",
  "Requires a separately registered local timer and its SQL fixture.");
  test.skip(({ browserName }) => browserName !== "chromium",
    "One disposable Chromium timer receipt is sufficient.");

  test("registered timer decides one current qualified answer", async ({ request, baseURL }) => {
    test.setTimeout(120_000);
    const origin = loopbackOrigin(baseURL);
    expect(origin).toBe("http://127.0.0.1:3100");
    const db = localService();
    const before = await db.from("gate2_screening_events")
      .select("id").eq("answer_id", answerId);
    expect(before.error).toBeNull();
    expect(before.data).toEqual([]);
    const offerBefore = await db.from("invites").select("state")
      .eq("id", offerId).single();
    expect(offerBefore.error).toBeNull();
    expect(offerBefore.data?.state).toBe("screening");

    const endpoint = await request.get(origin + "/api/inngest");
    expect(endpoint.status()).toBe(200);
    const diagnostic = await endpoint.json() as {
      mode?: string; function_count?: number;
    };
    expect(diagnostic.mode).toBe("dev");
    expect(diagnostic.function_count).toBeGreaterThan(0);

    await expect.poll(async () => {
      const result = await db.from("gate2_screening_events")
        .select("id,action,redacted_source_version")
        .eq("answer_id", answerId);
      if (result.error) throw result.error;
      return result.data;
    }, { timeout: 90_000, intervals: [1000, 2000, 3000] })
      .toEqual([expect.objectContaining({
        action: "qualify", redacted_source_version: expect.any(String),
      })]);
    const offerAfter = await db.from("invites").select("state")
      .eq("id", offerId).single();
    expect(offerAfter.error).toBeNull();
    expect(offerAfter.data?.state).toBe("invited");
  });
});
