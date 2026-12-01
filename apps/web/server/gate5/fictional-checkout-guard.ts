import { localFictionalCheckoutAllowed, type LocalProjectInspector } from
  "./fictional-checkout-local";

const projectRef = "qmbmyqistkgbkanizmaz";

export function fictionalCheckoutRequested(env: NodeJS.ProcessEnv = process.env) {
  return env.ENVOI_GATE5_FICTIONAL_CHECKOUT_ENABLED === "true" ||
    env.ENVOI_GATE5_LOCAL_FICTIONAL_CHECKOUT === "1";
}

/** The preview identity is checked before constructing any trusted DB or provider client. */
function previewFictionalCheckoutAllowed(env: NodeJS.ProcessEnv) {
  if (env.ENVOI_GATE5_LOCAL_FICTIONAL_CHECKOUT ||
    !fictionalCheckoutRequested(env) || env.VERCEL_ENV !== "preview" ||
    env.ENVOI_GATE5_FICTIONAL_WALKTHROUGH !== "true" ||
    env.ENVOI_GATE5_ISOLATION_APPROVED !== "true" ||
    env.ENVOI_GATE2_TEST_CHECKOUT_ENABLED !== "true" ||
    env.ENVOI_GATE2_TEST_WEBHOOK_ENABLED === "true" ||
    env.ENVOI_GATE2_TEST_REFUND_ENABLED === "true" ||
    !!env.STRIPE_TEST_SECRET_KEY || !!env.STRIPE_TEST_WEBHOOK_SECRET)
    return false;
  if (env.SUPABASE_URL !== `https://${projectRef}.supabase.co` ||
    env.ENVOI_GATE5_FICTIONAL_PROJECT_REF !== projectRef ||
    env.ENVOI_GATE2_TEST_PRODUCTION_PROJECT_REF === projectRef) return false;
  const deployment = env.VERCEL_DEPLOYMENT_ID;
  const project = env.VERCEL_PROJECT_ID;
  const commit = env.VERCEL_GIT_COMMIT_SHA;
  return !!deployment && !!project && !!commit &&
    deployment === env.ENVOI_GATE5_APPROVED_DEPLOYMENT_ID &&
    project === env.ENVOI_GATE5_APPROVED_VERCEL_PROJECT_ID &&
    commit === env.ENVOI_GATE5_APPROVED_COMMIT_SHA &&
    env.ENVOI_APP_ORIGIN === `https://${env.VERCEL_URL}`;
}

export function fictionalCheckoutMode(env: NodeJS.ProcessEnv = process.env,
  inspect?: LocalProjectInspector): "preview" | "local" | null {
  if (previewFictionalCheckoutAllowed(env)) return "preview";
  return localFictionalCheckoutAllowed(env, inspect) ? "local" : null;
}

export function fictionalCheckoutAllowed(env: NodeJS.ProcessEnv = process.env,
  inspect?: LocalProjectInspector) {
  return fictionalCheckoutMode(env, inspect) !== null;
}
