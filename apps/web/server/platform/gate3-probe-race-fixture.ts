import { randomUUID } from "node:crypto";
import { gate3ProbeFixtureConfig } from "./gate3-probe-fixture-config";

type HoldState = "armed" | "held" | "released" | "expired";
type HoldStage = "beforeDispatch" | "afterProvider";
type Hold = {
  token: string;
  stage: HoldStage;
  answerId: string | null;
  state: HoldState;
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
  return { state: hold.state, stage: hold.stage, answerId: hold.answerId };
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
    if (hold.answerId === answerId) throw new Error("Fictional probe hold expired");
    return;
  }
  if (hold.answerId !== null && hold.answerId !== answerId) return;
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
