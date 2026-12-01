import { pathToFileURL } from "node:url";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

function exactOrigin(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password &&
      !url.port && url.pathname === "/" && !url.search && !url.hash &&
      url.origin === value.replace(/\/$/, "") ? url.origin : null;
  } catch { return null; }
}

export function parsePinnedIntent(args) {
  if (args.length === 3 && args[0] === "batch" &&
      uuid.test(args[1]) && uuid.test(args[2]))
    return { respondentId: args[1], requestId: args[2] };
  if (args.length === 2 && args[0] === "referral" && uuid.test(args[1]))
    return { kind: "referral", vestingId: args[1] };
  throw new Error("Provide one pinned batch or referral UUID intent");
}

/** An operator-triggered caller; the protected route remains the authority. */
export async function invokeVisaTest({ execute = false, intent, env = process.env,
  request = fetch }) {
  if (!execute) return { status: "disabled", networkCalls: 0 };
  if (env.ENVOI_GATE5_VISA_TEST_OPERATOR_ENABLED !== "true" ||
      env.ENVOI_GATE5_VISA_TEST_ENABLED !== "true" ||
      env.ENVOI_GATE5_ISOLATION_APPROVED !== "true" ||
      env.ENVOI_GATE5_VISA_TEST_ISSUER_ORIGIN !== "test_provider")
    throw new Error("Protected TEST invocation is disabled");
  const origin = exactOrigin(env.ENVOI_GATE5_VISA_TEST_ORIGIN);
  if (!origin || origin !== exactOrigin(env.ENVOI_GATE5_APPROVED_PREVIEW_ORIGIN) ||
      !origin.endsWith(".vercel.app") ||
      env.ENVOI_GATE5_PREVIEW_PROJECT_REF === env.ENVOI_GATE5_PRODUCTION_PROJECT_REF ||
      !env.ENVOI_GATE5_PREVIEW_PROJECT_REF ||
      !env.ENVOI_GATE5_PRODUCTION_PROJECT_REF)
    throw new Error("Protected preview origin or isolation receipt is absent");
  const secret = env.ENVOI_GATE5_VISA_TEST_SECRET;
  if (typeof secret !== "string" || secret.length < 32 || secret.length > 128)
    throw new Error("Protected TEST bearer is absent");
  if (intent.kind === "referral") {
    if (intent.vestingId !== env.ENVOI_GATE5_VISA_TEST_VESTING_ID)
      throw new Error("Referral intent is not pinned");
  } else if (intent.respondentId !== env.ENVOI_GATE5_VISA_TEST_RESPONDENT_ID ||
      intent.requestId !== env.ENVOI_GATE5_VISA_TEST_REQUEST_ID) {
    throw new Error("Batch intent is not pinned");
  }
  const response = await request(`${origin}/api/internal/gate5/visa-test`, {
    method: "POST", headers: { authorization: `Bearer ${secret}`,
      "content-type": "application/json" }, body: JSON.stringify(intent),
    redirect: "error", cache: "no-store",
  });
  if (response.headers.get("cache-control") !== "private, no-store")
    throw new Error("Private TEST route response is unverified");
  const result = await response.json();
  const source = intent.kind === "referral" ? "referral_vesting" :
    "approved_answer_batch";
  if (response.status === 503 && result.status === "unavailable" &&
      result.mode === "tremendous_test_sandbox" && result.source === source &&
      result.notice === "TEST sandbox outcome unconfirmed. No delivery claimed. Retry only this pinned intent.")
    return { status: "pending", retrySameIntent: true };
  if (response.status !== 200 || result.mode !== "tremendous_test_sandbox" ||
      result.source !== source ||
      result.notice !== "TEST sandbox only. No real Visa issued." ||
      !["below_minimum", "ordered", "delivered", "failed", "blocked"].includes(result.status))
    throw new Error("Protected TEST route response is unverified");
  return { status: result.status, notice: result.notice };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const execute = args[0] === "--execute";
  try {
    const intent = parsePinnedIntent(execute ? args.slice(1) : args);
    const result = await invokeVisaTest({ execute, intent });
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } catch {
    // Never echo the bearer, private route body or provider data in operator logs.
    process.stderr.write("Protected TEST invocation refused or unavailable.\n");
    process.exitCode = 1;
  }
}
