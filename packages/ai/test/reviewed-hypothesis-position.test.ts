import { expect, it } from "vitest";
import { hasFrozenHypothesisPositions } from "../src/reviewed-analysis-decision.js";

it("binds human hypothesis authorizations to frozen brief positions", () => {
  const frozen = ["A fictional receipt helps.", "A fictional prompt helps."];
  expect(hasFrozenHypothesisPositions(frozen, frozen.map((hypothesis) => ({
    hypothesis })))).toBe(true);
  expect(hasFrozenHypothesisPositions(frozen, [
    { hypothesis: frozen[1]! }, { hypothesis: frozen[0]! },
  ])).toBe(false);
  expect(hasFrozenHypothesisPositions(frozen, [
    { hypothesis: frozen[0]! }, { hypothesis: frozen[0]! },
  ])).toBe(false);
  expect(hasFrozenHypothesisPositions(frozen, [
    { hypothesis: frozen[0]! },
  ])).toBe(false);
  expect(hasFrozenHypothesisPositions(frozen, [
    { hypothesis: frozen[0]! }, { hypothesis: "Revised fictional brief." },
  ])).toBe(false);
});
