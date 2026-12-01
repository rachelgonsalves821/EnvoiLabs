import { expect, it } from "vitest";
import { analystTextDigest } from "../src/analyst-draft.js";
import { exactReviewedItemBytes, reviewedJson } from "../src/reviewed-json.js";

it("binds reviewer items by parsed fields regardless of JSON object key order", async () => {
  const item = { position: 1, claim: "Fictional café receipt 🍲",
    score: { numerator: 2, denominator: 10 }, sources: [{ version: "v1", start: 4 }] };
  const reordered = { sources: [{ start: 4, version: "v1" }],
    score: { denominator: 10, numerator: 2 }, claim: item.claim, position: 1 };
  expect(JSON.stringify(item)).not.toBe(JSON.stringify(reordered));
  expect(reviewedJson(item)).toBe(reviewedJson(reordered));
  expect(await analystTextDigest(reviewedJson(item)))
    .toBe(await analystTextDigest(reviewedJson(reordered)));
  expect(await analystTextDigest(reviewedJson({ ...reordered, claim: `${item.claim}!` })))
    .not.toBe(await analystTextDigest(reviewedJson(item)));
  expect(() => reviewedJson({ ...item, claim: undefined })).toThrow();
});

it("refuses noncanonical or hidden reviewer item bytes before a restricted receipt", () => {
  const item = { action: "edit", text: "Reviewed café 🍲 answer",
    textDigest: "a".repeat(64), qualificationReceiptId: "qualified-fictional" };
  const canonical = reviewedJson(item);
  expect(exactReviewedItemBytes(canonical, item)).toBe(true);
  expect(exactReviewedItemBytes(JSON.stringify(item), item)).toBe(false);
  const withHiddenDuplicate = canonical.replace('"text":"Reviewed café 🍲 answer"',
    '"text":"Private fictional sentinel","text":"Reviewed café 🍲 answer"');
  expect(JSON.parse(withHiddenDuplicate)).toEqual(JSON.parse(canonical));
  expect(exactReviewedItemBytes(withHiddenDuplicate, item)).toBe(false);
  expect(exactReviewedItemBytes(`${canonical} `, item)).toBe(false);
  expect(exactReviewedItemBytes(canonical.replace("café", "caf\\u00e9"), item))
    .toBe(false);
  expect(exactReviewedItemBytes(canonical, { ...item,
    text: "Changed reviewed answer" })).toBe(false);
  expect(exactReviewedItemBytes("{invalid", item)).toBe(false);
});
