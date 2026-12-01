import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { localFictionalIssuerClient, markLocalFictionalReferral } from
  "../e2e/support/local-fictional-issuer";

const { exec, read } = vi.hoisted(() => ({ exec: vi.fn(), read: vi.fn() }));
vi.mock("node:child_process", async (original) => ({
  ...await original<typeof import("node:child_process")>(), execFileSync: exec,
}));
vi.mock("node:fs", async (original) => ({
  ...await original<typeof import("node:fs")>(), readFileSync: read,
}));

const payoutId = "11111111-1111-4111-8111-111111111111";

describe("disposable fictional issuer receipt", () => {
  beforeEach(() => {
    vi.stubEnv("ENVOI_TEST_LOCAL_SUPABASE", "1");
    vi.stubEnv("ENVOI_GATE5_DISTINCT_ISSUER", "1");
    vi.stubEnv("SUPABASE_URL", "http://127.0.0.1:54321");
    vi.stubEnv("ENVOI_GATE5_MOUNTED_DB_CONTAINER", "supabase_db_gate5-auth-1234abcd");
    read.mockReturnValue('project_id = "gate5-auth-1234abcd"\n');
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });

  it("accepts PostgreSQL's text booleans only from the matching local role call", async () => {
    exec.mockReturnValueOnce("FICTIONAL_ISSUER:true\n")
      .mockReturnValueOnce("FICTIONAL_ISSUER:false\n");
    const issuer = localFictionalIssuerClient();
    expect(await issuer.rpc("claim_gate2_payout_issuer", {
      supplied_payout_id: payoutId, supplied_origin: "fictional",
    })).toMatchObject({ data: true, error: null });
    expect(await issuer.rpc("claim_gate2_payout_issuer", {
      supplied_payout_id: payoutId, supplied_origin: "fictional",
    })).toMatchObject({ data: false, error: null });
    expect(exec).toHaveBeenCalledTimes(2);
    const args = exec.mock.calls[0]?.[1] as string[];
    expect(args).toContain("supabase_db_gate5-auth-1234abcd");
    expect(exec.mock.calls[0]?.[2]?.input).toContain("set local role gate2_fictional_issuer");
  });

  it("refuses a mismatched project receipt before touching the database", () => {
    read.mockReturnValue('project_id = "gate5-auth-deadbeef"\n');
    expect(() => localFictionalIssuerClient()).toThrow(/receipt does not match/u);
    expect(exec).not.toHaveBeenCalled();
  });

  it("accepts only the scope runner's exact generated project and matching config", async () => {
    vi.stubEnv("ENVOI_GATE5_MOUNTED_DB_CONTAINER", "supabase_db_gate5-scope-a1b2c3d4");
    read.mockReturnValue('project_id = "gate5-scope-a1b2c3d4"\n');
    exec.mockReturnValueOnce("FICTIONAL_ISSUER:true\n");
    const issuer = localFictionalIssuerClient();
    expect(await issuer.rpc("claim_gate2_payout_issuer", {
      supplied_payout_id: payoutId, supplied_origin: "fictional",
    })).toMatchObject({ data: true, error: null });
    expect(exec.mock.calls[0]?.[1]).toContain("supabase_db_gate5-scope-a1b2c3d4");
    expect(read.mock.calls[0]?.[0]).toMatch(/\.gate5-auth[\\/]supabase[\\/]config\.toml$/u);
  });

  it("refuses the scope runner when its local config names a different project", () => {
    vi.stubEnv("ENVOI_GATE5_MOUNTED_DB_CONTAINER", "supabase_db_gate5-scope-a1b2c3d4");
    read.mockReturnValue('project_id = "gate5-scope-deadbeef"\n');
    expect(() => localFictionalIssuerClient()).toThrow(/receipt does not match/u);
    expect(exec).not.toHaveBeenCalled();
  });

  it("refuses an unrelated project even with a matching forged config", () => {
    vi.stubEnv("ENVOI_GATE5_MOUNTED_DB_CONTAINER", "supabase_db_other-agent-a1b2c3d4");
    read.mockReturnValue('project_id = "other-agent-a1b2c3d4"\n');
    expect(() => localFictionalIssuerClient()).toThrow(/disposable pinned migration database/u);
    expect(read).not.toHaveBeenCalled();
    expect(exec).not.toHaveBeenCalled();
  });

  it("refuses extra output around an otherwise valid issuer receipt", async () => {
    exec.mockReturnValue("NOTICE: unexpected output\nFICTIONAL_ISSUER:true\n");
    const issuer = localFictionalIssuerClient();
    expect(await issuer.rpc("claim_gate2_payout_issuer", {
      supplied_payout_id: payoutId, supplied_origin: "fictional",
    })).toMatchObject({ data: null, error: { message: /failed/u } });
  });

  it("uses the separate local role for the one-time provider create claim", async () => {
    exec.mockReturnValueOnce("FICTIONAL_ISSUER:true\n")
      .mockReturnValueOnce("FICTIONAL_ISSUER:false\n");
    const issuer = localFictionalIssuerClient();
    expect(await issuer.rpc("claim_gate2_sandbox_payout_create", {
      supplied_payout_id: payoutId,
    })).toMatchObject({ data: true, error: null });
    expect(await issuer.rpc("claim_gate2_sandbox_payout_create", {
      supplied_payout_id: payoutId,
    })).toMatchObject({ data: false, error: null });
    expect(exec.mock.calls[0]?.[2]?.input).toContain(
      `public.claim_gate2_sandbox_payout_create('${payoutId}'::uuid)`);
    expect(exec.mock.calls[0]?.[2]?.input).toContain("set local role gate2_fictional_issuer");
  });
  it("marks only the pinned fictional referral vesting through the separate local role", async () => {
    exec.mockReturnValueOnce("FICTIONAL_ISSUER:true\n");
    expect(await markLocalFictionalReferral(payoutId))
      .toMatchObject({ data: true, error: null });
    expect(exec.mock.calls[0]?.[2]?.input).toContain(
      `public.mark_gate2_fictional_referral('${payoutId}'::uuid)`);
    expect(exec.mock.calls[0]?.[2]?.input).toContain("set local role gate2_fictional_issuer");
    await expect(markLocalFictionalReferral("not-a-uuid"))
      .rejects.toThrow(/Invalid disposable issuer UUID/u);
    expect(exec).toHaveBeenCalledTimes(1);
  });
});
