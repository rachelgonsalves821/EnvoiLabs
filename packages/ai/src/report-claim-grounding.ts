/** A narrow mechanical check on explicit universal respondent claims. It is
 * not a substitute for an independent semantic reviewer of the claim. */
export function isUniversalRespondentClaim(claim: string): boolean {
  return /^\s*(?:(?:every|each)\s+(?:respondent|participant|interviewee)s?\b|all\s+(?:\d{1,5}\s+)?(?:respondents|participants|interviewees)\b|everyone\b)/iu.test(claim);
}

export function claimCountLanguageConsistent(claim: string, count: number,
  total: number, contraryCount: number): boolean {
  if (!Number.isSafeInteger(count) || !Number.isSafeInteger(total)
    || !Number.isSafeInteger(contraryCount) || count < 1 || total < count
    || contraryCount < 0) return false;
  // This contract has only the whole-study population. Segment membership
  // needs its own frozen denominator and source receipt before publication.
  if (/^\s*among\b/iu.test(claim)) return false;
  const allCount = /^\s*all\s+(\d{1,5})\s+(?:respondents|participants|interviewees)\b/iu
    .exec(claim);
  if (allCount && Number(allCount[1]) !== total) return false;
  if (isUniversalRespondentClaim(claim)
    && (count !== total || contraryCount !== 0)) return false;
  const majority = /^\s*(?:most\s+(?:(?:of\s+)?(?:the\s+)?)?(?:respondents|participants|interviewees)|(?:a|the)\s+majority\s+of\s+(?:respondents|participants|interviewees))\b/iu.test(claim);
  const overHalf = /^\s*more\s+than\s+half\s+(?:of\s+)?(?:the\s+)?(?:respondents|participants|interviewees)\b/iu.test(claim);
  if ((majority || overHalf) && count <= total / 2) return false;
  const half = /^\s*half\s+(?:of\s+)?(?:the\s+)?(?:respondents|participants|interviewees)\b/iu.test(claim);
  if (half && count !== total / 2) return false;
  const declaredCounts = claim.matchAll(
    /\b(\d{1,5})\s+(?:out\s+)?of\s+(\d{1,5})\s+(?:respondents|participants|interviewees)\b/giu);
  for (const match of declaredCounts) {
    if (Number(match[1]) !== count || Number(match[2]) !== total) return false;
  }
  return true;
}
