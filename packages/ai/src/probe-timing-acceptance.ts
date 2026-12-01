import { scorePersistedProbeSnapshot, type PersistedProbeScore,
  type PersistedTimedProbeSnapshot } from "./probe-opportunity-coverage.js";

export interface ProbeBrowserRun {
  readonly answerId: string;
  readonly modality: "voice" | "typed";
  readonly device: "ios-safari" | "android-chrome";
  readonly evidence: "emulated-browser" | "physical-device";
}

export interface ProbeTimingAcceptance {
  readonly overall: PersistedProbeScore;
  readonly voice: PersistedProbeScore;
  readonly typed: PersistedProbeScore;
  readonly byDevice: Readonly<Record<ProbeBrowserRun["device"], PersistedProbeScore>>;
  readonly physicalDeviceEvidence: boolean;
  /** Conservative fixture floor, not an approved product success policy. */
  readonly latencyEvidenceSufficient: boolean;
  /** Null until terminal and balanced measured-sample conditions are satisfied. */
  readonly underSixSecondP95: boolean | null;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Join a complete private snapshot to the browser's predeclared 20+20 run manifest. */
export function assessProbeTimingAcceptance(snapshot: PersistedTimedProbeSnapshot &
  { readonly studyId: string }, runs: readonly ProbeBrowserRun[], expectedStudyId: string,
): ProbeTimingAcceptance {
  if (!uuid.test(expectedStudyId) || snapshot.studyId.toLowerCase() !== expectedStudyId.toLowerCase()
    || runs.length !== 40 || snapshot.recordedCount !== 40)
    throw new Error("Incomplete probe timing cohort");
  const overall = scorePersistedProbeSnapshot(snapshot);
  const manifest = new Map<string, ProbeBrowserRun>();
  for (const run of runs) {
    if (!run || !uuid.test(run.answerId) || !["voice", "typed"].includes(run.modality)
      || !["ios-safari", "android-chrome"].includes(run.device)
      || !["emulated-browser", "physical-device"].includes(run.evidence)
      || manifest.has(run.answerId.toLowerCase())) throw new Error("Invalid probe timing manifest");
    manifest.set(run.answerId.toLowerCase(), run);
  }
  if (runs.filter((run) => run.modality === "voice").length !== 20
    || runs.filter((run) => run.modality === "typed").length !== 20
    || snapshot.items.some((item) => !manifest.has(item.answerId.toLowerCase())))
    throw new Error("Incomplete probe timing cohort");
  const subset = (predicate: (run: ProbeBrowserRun) => boolean): PersistedProbeScore => {
    const items = snapshot.items.filter((item) => predicate(manifest.get(item.answerId.toLowerCase())!));
    return scorePersistedProbeSnapshot({ recordedCount: items.length, items });
  };
  const voice = subset((run) => run.modality === "voice");
  const typed = subset((run) => run.modality === "typed");
  const byDevice = { "ios-safari": subset((run) => run.device === "ios-safari"),
    "android-chrome": subset((run) => run.device === "android-chrome") };
  const latencyEvidenceSufficient = overall.coverage.terminalCoverageComplete
    && overall.coverage.terminal === 40 && overall.outcomes.rendered >= 20
    && voice.outcomes.rendered >= 10 && typed.outcomes.rendered >= 10
    && byDevice["ios-safari"].outcomes.rendered >= 10
    && byDevice["android-chrome"].outcomes.rendered >= 10;
  return { overall, voice, typed, byDevice,
    physicalDeviceEvidence: runs.every((run) => run.evidence === "physical-device")
      && byDevice["ios-safari"].coverage.survivingRecorded > 0
      && byDevice["android-chrome"].coverage.survivingRecorded > 0,
    latencyEvidenceSufficient,
    underSixSecondP95: latencyEvidenceSufficient
      ? overall.outcomes.renderedP95Ms! < 6000 : null };
}
