import { describe, expect, it } from "vitest";
import { containsJoinedReportPrivateSentinel } from "../e2e/support/gate5-private-sentinels";

describe("joined fictional report private sentinels", () => {
  it("detects an ordinary planted email in report text", () => {
    expect(containsJoinedReportPrivateSentinel(
      'Safe quote. Contact: avery.fictional@example.test')).toBe(true);
  });

  it("detects each other planted private field", () => {
    for (const value of ["Avery Fictional", "555-010-0842",
      "42 Fictional Lane", "Imaginary Works Inc"]) {
      expect(containsJoinedReportPrivateSentinel(value)).toBe(true);
    }
  });

  it("accepts safe redacted report text", () => {
    expect(containsJoinedReportPrivateSentinel(
      'A respondent described a meal decision; [private details redacted].'))
      .toBe(false);
  });
});
