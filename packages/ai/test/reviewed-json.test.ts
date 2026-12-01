import { expect, it } from "vitest";
import { analystTextDigest } from "../src/analyst-draft.js";
import { reviewedJson } from "../src/reviewed-json.js";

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
