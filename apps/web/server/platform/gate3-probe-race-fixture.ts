import { randomUUID } from "node:crypto";
import { gate3ProbeFixtureConfig } from "./gate3-probe-fixture-config";

type HoldState = "armed" | "held" | "released" | "expired";
type HoldStage = "beforeDispatch" | "afterProvider" | "afterSend";
type WorkerOutcome = "committed" | "stale" | "unavailable"
  | "ineligible" | "disabled" | "error";
type Hold = {
  token: string;
  stage: HoldStage;
  answerId: string | null;
  state: HoldState;
  workerOutcomes: WorkerOutcome[];
  workerCompletions: number;
  earlyWorkerOutcomes: Map<string, { count: number; outcomes: WorkerOutcome[] }>;
  wait: Promise<"released" | "expired">;
  resolve: (result: "released" | "expired") => void;
  timer: ReturnType<typeof setTimeout>;
};
type Registry = { current: Hold | null };
const registryKey = "__envoiGate3FictionalProbeHoldV1";
const answerUuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function registry(): Registry {
  const global = globalThis as typeof globalThis & Record<string, unknown>;
  if (!global[registryKey]) global[registryKey] = { current: null };
  return global[registryKey] as Registry;
}

export function gate3ProbeRaceFixtureEnabled(env: NodeJS.ProcessEnv) {
  return gate3ProbeFixtureConfig(env) !== null
    && env.ENVOI_GATE3_PROBE_RACE_FIXTURE === "1"
    && /^[A-Za-z0-9_-]{32,}$/.test(env.ENVOI_GATE3_PROBE_RACE_SECRET ?? "");
}

/** Arms exactly one answer on a disposable, single-process local server. */
export function armNextGate3ProbeHold(stage: HoldStage = "beforeDispatch") {
  if (!gate3ProbeRaceFixtureEnabled(process.env)) return null;
  const slot = registry();
  if (slot.current?.state === "armed" || slot.current?.state === "held") return null;
  let resolve!: Hold["resolve"];
  const wait = new Promise<"released" | "expired">((done) => { resolve = done; });
  const hold: Hold = { token: randomUUID(), stage, answerId: null,
    workerOutcomes: [], workerCompletions: 0,
    earlyWorkerOutcomes: new Map(),
    state: "armed", wait, resolve, timer: undefined as unknown as Hold["timer"] };
  hold.timer = setTimeout(() => {
    if (hold.state !== "armed" && hold.state !== "held") return;
    hold.state = "expired";
    hold.resolve("expired");
  }, 9_000);
  slot.current = hold;
  return hold.token;
}

export function gate3ProbeHoldStatus(token: string) {
  if (!gate3ProbeRaceFixtureEnabled(process.env)) return null;
  const hold = registry().current;
  if (!hold || hold.token !== token) return null;
  return { state: hold.state, stage: hold.stage, answerId: hold.answerId,
    ...(hold.stage === "afterSend" ? { workerOutcomes: hold.workerOutcomes,
      workerCompletions: hold.workerCompletions } : {}) };
}

/** Only the local registered worker records its outcome; no private source is exposed. */
export function noteGate3ProbeWorkerOutcome(answerId: string,
  outcome: WorkerOutcome) {
  if (!gate3ProbeRaceFixtureEnabled(process.env) || !answerUuid.test(answerId)) return;
  const hold = registry().current;
  if (!hold || hold.stage !== "afterSend") return;
  if (hold.answerId === null) {
    const early = hold.earlyWorkerOutcomes.get(answerId);
    if (!early && hold.earlyWorkerOutcomes.size >= 8) return;
    const recorded = early ?? { count: 0, outcomes: [] };
    recorded.count += 1;
    if (recorded.outcomes.length < 8) recorded.outcomes.push(outcome);
    hold.earlyWorkerOutcomes.set(answerId, recorded);
    return;
  }
  if (hold.answerId !== answerId) return;
  hold.workerCompletions += 1;
  if (hold.workerOutcomes.length < 8) hold.workerOutcomes.push(outcome);
}

export function releaseGate3ProbeHold(token: string, answerId: string) {
  if (!gate3ProbeRaceFixtureEnabled(process.env) || !answerUuid.test(answerId)) return false;
  const hold = registry().current;
  if (!hold || hold.token !== token || hold.answerId !== answerId
    || hold.state !== "held") return false;
  clearTimeout(hold.timer);
  hold.state = "released";
  hold.resolve("released");
  return true;
}

async function awaitHold(answerId: string, stage: HoldStage) {
  if (!gate3ProbeRaceFixtureEnabled(process.env) || !answerUuid.test(answerId)) return;
  const hold = registry().current;
  if (!hold || hold.stage !== stage || hold.state === "released") return;
  if (hold.state === "expired") {
    throw new Error("Fictional probe hold expired");
  }
  if (hold.answerId !== null && hold.answerId !== answerId) return;
  if (hold.answerId === null && stage === "afterSend") {
    const early = hold.earlyWorkerOutcomes.get(answerId);
    hold.workerCompletions = early?.count ?? 0;
    hold.workerOutcomes = early?.outcomes ?? [];
    hold.earlyWorkerOutcomes.clear();
  }
  hold.answerId = answerId;
  hold.state = "held";
  if (await hold.wait !== "released") throw new Error("Fictional probe hold expired");
}

/** Called after the durable upload clock and before sending the worker event. */
export const awaitGate3ProbeAfterReceipt = (answerId: string) =>
  awaitHold(answerId, "beforeDispatch");
/** Also fences a qualified event that races the upload-clock route. */
export const awaitGate3ProbeBeforeDispatch = (answerId: string) =>
  awaitHold(answerId, "beforeDispatch");
/** Holds a fictional provider result before the locked decision writer. */
export const awaitGate3ProbeAfterProvider = (answerId: string) =>
  awaitHold(answerId, "afterProvider");
/** Called only after the local Inngest client has accepted the ID-only event. */
export const awaitGate3ProbeAfterSend = (answerId: string) =>
  awaitHold(answerId, "afterSend");
