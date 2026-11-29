import { Inngest } from "inngest";
import { serve } from "inngest/next";
import { gate1ExpiryFunction } from "../../../inngest/platform/gate1-expiry";
import { gate1PrivateAnswersFunction } from "../../../inngest/platform/gate1-private-answers";
import { gate3ProbeWakeFunction } from "../../../inngest/platform/gate3-probe-wake";
import { gate1InngestConfig } from "../../../server/platform/gate1-inngest-config";
import { gate3ProbeFixtureConfig, runGate3ProbeFixtureEvent,
} from "../../../server/platform/gate3-probe-fixture-runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function handlers() {
  const gate1 = gate1InngestConfig(process.env);
  const probeFixture = gate3ProbeFixtureConfig(process.env);
  if (!gate1 && !probeFixture) {
    const unavailable = () => new Response(null, { status: 404 });
    return { GET: unavailable, POST: unavailable, PUT: unavailable };
  }
  const client = new Inngest({ id: "envoi-labs",
    ...(gate1?.client ?? probeFixture!.client) });
  const functions = [
    ...(gate1?.expiryEnabled ? [gate1ExpiryFunction(client)] : []),
    ...(gate1?.privateAnswersEnabled ? [gate1PrivateAnswersFunction(client)] : []),
    ...(probeFixture ? [gate3ProbeWakeFunction(client,
      runGate3ProbeFixtureEvent)] : []),
  ];
  return serve({ client, functions });
}

export const { GET, POST, PUT } = handlers();
