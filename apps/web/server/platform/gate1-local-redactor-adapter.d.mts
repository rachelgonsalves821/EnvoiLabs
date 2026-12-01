export function createLocalGate1Redactor(config: {
  executable?: string; script?: string; manifest?: string; manifestSha256?: string;
  report?: string; reportSha256?: string; policyDigest?: string;
  contextModel?: string; casingModel?: string; pythonPath?: string;
}): { policyDigest: string; qualificationDigest: string;
  redact: (text: string) => Promise<string> };
