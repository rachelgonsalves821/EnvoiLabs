import { readReportDisplay, type PublicReportQuote } from "./report-reader.js";

/** Gate 2 must implement this as one authorized, current report/source read. */
export interface CurrentReportQuotePort {
  readCurrentQuote(input: QuoteLinkRequest): Promise<unknown | null>;
}

export interface QuoteLinkRequest {
  readonly reportId: string;
  readonly studyId: string;
  readonly quote: PublicReportQuote;
}

export interface VerifiedQuoteTarget {
  readonly reportId: string;
  readonly studyId: string;
  readonly transcriptId: string;
  readonly sourceVersion: string;
  readonly startChar: number;
  readonly endChar: number;
  readonly kind: "typed" | "voice";
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const exactFields = (value: Record<string, unknown>, expected: readonly string[]) =>
  Object.keys(value).sort().join(",") === [...expected].sort().join(",");
const sameId = (left: string, right: string) => left.toLowerCase() === right.toLowerCase();
const sameQuote = (left: PublicReportQuote, right: PublicReportQuote) =>
  sameId(left.studyId, right.studyId) && sameId(left.transcriptId, right.transcriptId)
  && sameId(left.sourceVersion, right.sourceVersion)
  && left.startChar === right.startChar && left.endChar === right.endChar
  && left.exactText === right.exactText && left.confidence === right.confidence;

/** No URL or transcript text leaves this boundary. The target must be re-read
 * by the authenticated click route; a prior target is never a current grant. */
export async function resolveCurrentReportQuote(port: CurrentReportQuotePort,
  request: QuoteLinkRequest): Promise<VerifiedQuoteTarget | null> {
  const { quote } = request;
  if (!uuid.test(request.reportId) || !uuid.test(request.studyId)
    || !record(quote) || !exactFields(quote,
      ["studyId", "transcriptId", "sourceVersion", "startChar", "endChar",
        "exactText", "confidence"])
    || typeof quote.studyId !== "string"
    || !uuid.test(quote.transcriptId) || !uuid.test(quote.sourceVersion)
    || !sameId(request.studyId, quote.studyId)
    || !Number.isSafeInteger(quote.startChar) || !Number.isSafeInteger(quote.endChar)
    || quote.startChar < 0 || quote.endChar <= quote.startChar
    || typeof quote.exactText !== "string" || !quote.exactText.trim()
    || typeof quote.confidence !== "number" || !Number.isFinite(quote.confidence)
    || quote.confidence < 0 || quote.confidence > 1
    || Array.from(quote.exactText).length !== quote.endChar - quote.startChar)
    return null;
  try {
    const raw = await port.readCurrentQuote(request);
    if (!record(raw) || !exactFields(raw, ["report", "source"])) return null;
    const display = await readReportDisplay({ readCurrent: async () => raw.report },
      request.studyId);
    if (display.kind !== "ready" || !sameId(display.report.reportId, request.reportId))
      return null;
    const member = display.report.summary.themes.some((theme) =>
      [...theme.supportingQuotes, ...theme.contradictingQuotes]
        .some((item) => sameQuote(item, quote)));
    if (!member || !record(raw.source) || !exactFields(raw.source,
      ["reportId", "studyId", "transcriptId", "sourceVersion", "redactedText",
        "kind", "currentQualified", "researcherAccess"])) return null;
    const source = raw.source;
    if (source.currentQualified !== true || source.researcherAccess !== true
      || source.reportId !== request.reportId || source.studyId !== request.studyId
      || source.transcriptId !== quote.transcriptId
      || source.sourceVersion !== quote.sourceVersion
      || (source.kind !== "typed" && source.kind !== "voice")
      || typeof source.redactedText !== "string"
      || Array.from(source.redactedText).slice(quote.startChar, quote.endChar).join("")
        !== quote.exactText) return null;
    return Object.freeze({ reportId: request.reportId, studyId: request.studyId,
      transcriptId: quote.transcriptId, sourceVersion: quote.sourceVersion,
      startChar: quote.startChar, endChar: quote.endChar, kind: source.kind });
  } catch { return null; }
}
