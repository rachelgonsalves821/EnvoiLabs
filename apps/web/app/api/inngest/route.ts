import { Inngest } from "inngest";
import { serve } from "inngest/next";
import { gate1ExpiryFunction } from "../../../inngest/platform/gate1-expiry";
import { gate1PrivateAnswersFunction } from "../../../inngest/platform/gate1-private-answers";
import { gate1ConfirmedAudioRetentionFunction } from "../../../inngest/platform/gate1-confirmed-audio-retention";
import { gate1SavedAnswerFunction } from "../../../inngest/platform/gate1-saved-answer";
import { gate3ProbeWakeFunction } from "../../../inngest/platform/gate3-probe-wake";
import { trustedClient } from "../../../server/auth/supabase";
import { gate3ProbeTerminalFunction } from "../../../inngest/platform/gate3-probe-terminal";
import { gate2ScreeningFixtureFunction } from
  "../../../inngest/platform/gate2-screening-fixture";
import { gate1InngestConfig } from "../../../server/platform/gate1-inngest-config";
import { createGate1ConfirmedAudioCleanupDb } from "../../../server/platform/gate1-confirmed-audio-cleanup-db";
import { createGate1ConfirmedAudioStoragePorts } from "../../../server/platform/gate1-confirmed-audio-cleanup";
import { audioBucket } from "../../../server/respondent/private-audio";
import { gate1SavedAnswerFixtureConfig, runGate1SavedAnswerFixture,
} from "../../../server/platform/gate1-saved-answer-fixture-runtime";
import { gate3ProbeFixtureConfig, runGate3ProbeFixtureEvent,
} from "../../../server/platform/gate3-probe-fixture-runtime";
import { gate2ScreeningFixtureConfig } from
  "../../../server/platform/gate2-screening-fixture-runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function handlers() {
  const gate1 = gate1InngestConfig(process.env);
  const probeFixture = gate3ProbeFixtureConfig(process.env);
  const savedAnswerFixture = gate1SavedAnswerFixtureConfig(process.env);
  const screeningFixture = gate2ScreeningFixtureConfig(process.env);
  if (!gate1 && !probeFixture && !screeningFixture) {
    const unavailable = () => new Response(null, { status: 404 });
    return { GET: unavailable, POST: unavailable, PUT: unavailable };
  }
  const client = new Inngest({ id: "envoi-labs",
    ...(gate1?.client ?? probeFixture?.client ?? screeningFixture!.client) });
  const retention = gate1?.confirmedAudioRetentionEnabled
    ? gate1ConfirmedAudioRetentionFunction(client, process.env, () => {
      const database = trustedClient();
      if (!database) throw new Error("Confirmed audio cleanup database unavailable.");
      return { ...createGate1ConfirmedAudioCleanupDb(database),
        ...createGate1ConfirmedAudioStoragePorts(database.storage.from(audioBucket)) };
    }) : null;
  const functions = [
    ...(gate1?.expiryEnabled ? [gate1ExpiryFunction(client)] : []),
    ...(gate1?.privateAnswersEnabled ? [gate1PrivateAnswersFunction(client)] : []),
    ...(savedAnswerFixture ? [gate1SavedAnswerFunction(client,
      runGate1SavedAnswerFixture)] : []),
    ...(probeFixture ? [gate3ProbeWakeFunction(client,
      runGate3ProbeFixtureEvent), gate3ProbeTerminalFunction(client)] : []),
    ...(screeningFixture ? [gate2ScreeningFixtureFunction(client)] : []),
    ...(retention ? [retention] : []),
  ];
  return serve({ client, functions });
}

export const { GET, POST, PUT } = handlers();
