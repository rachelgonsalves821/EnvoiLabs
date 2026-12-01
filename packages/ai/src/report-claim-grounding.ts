/** A narrow mechanical check on explicit universal respondent claims. It is
 * not a substitute for an independent semantic reviewer of the claim. */
export function isUniversalRespondentClaim(claim: string): boolean {
  return /^\s*(?:(?:every|each)\s+(?:respondent|participant|interviewee)s?\b|all\s+(?:respondents|participants|interviewees)\b|everyone\b)/iu.test(claim);
}

export function claimCountLanguageConsistent(claim: string, count: number,
  total: number, contraryCount: number): boolean {
  if (!Number.isSafeInteger(count) || !Number.isSafeInteger(total)
    || !Number.isSafeInteger(contraryCount) || count < 1 || total < count
    || contraryCount < 0) return false;
  return !isUniversalRespondentClaim(claim)
    || (count === total && contraryCount === 0);
}
