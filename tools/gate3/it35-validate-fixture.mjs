const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const fields = "answerId,cookie,guideQuestionId,respondentId,sessionId";

/** Shape and uniqueness only. The disposable seed must prove cookie ownership. */
export function validateIt35Respondents(rows) {
  if (!Array.isArray(rows) || rows.length !== 200
    || rows.some((row) => !row || typeof row !== "object"
      || Object.keys(row).sort().join() !== fields
      || ![row.answerId, row.guideQuestionId, row.respondentId,
        row.sessionId].every((value) => typeof value === "string" && uuid.test(value))
      || typeof row.cookie !== "string" || !row.cookie.trim()))
    throw new Error("Exactly 200 valid fictional respondent rows are required.");
  for (const field of ["answerId", "respondentId", "sessionId", "cookie"]) {
    const values = rows.map((row) => field === "cookie"
      ? row.cookie.trim() : row[field].toLowerCase());
    if (new Set(values).size !== 200)
      throw new Error("IT-3.5 fixture reuses a respondent, session, answer or cookie.");
  }
  return rows;
}

/** Preflight only: the injected authority must resolve the cookie without any
 * caller-supplied identity, then check answer ownership in the current DB. */
export async function verifyIt35CookieOwnership(rows, authority) {
  try {
    validateIt35Respondents(rows);
    if (typeof authority?.resolveCookie !== "function"
      || typeof authority?.ownsCurrentAnswer !== "function") return false;
    const authUsers = new Set();
    for (const row of rows) {
      const identity = await authority.resolveCookie(row.cookie);
      if (!identity || Object.keys(identity).sort().join() !== "authUserId,respondentId"
        || typeof identity.authUserId !== "string"
        || !uuid.test(identity.authUserId)
        || identity.respondentId?.toLowerCase() !== row.respondentId.toLowerCase()
        || authUsers.has(identity.authUserId.toLowerCase())) return false;
      authUsers.add(identity.authUserId.toLowerCase());
      if (await authority.ownsCurrentAnswer({ authUserId: identity.authUserId,
        respondentId: row.respondentId, sessionId: row.sessionId,
        answerId: row.answerId, guideQuestionId: row.guideQuestionId }) !== true)
        return false;
    }
    return authUsers.size === 200;
  } catch { return false; }
}
