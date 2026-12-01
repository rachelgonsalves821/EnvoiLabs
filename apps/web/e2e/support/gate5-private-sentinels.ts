const privateSentinels = /Avery Fictional|avery\.fictional@example\.test|555-010-0842|42 Fictional Lane|Imaginary Works Inc/iu;

export function containsJoinedReportPrivateSentinel(text: string): boolean {
  return privateSentinels.test(text);
}
