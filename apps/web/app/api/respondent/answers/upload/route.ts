import type { NextRequest } from "next/server";
import { startAudioUpload, writeReservedAudio } from "../../../../../server/respondent/private-audio";

export function POST(request: NextRequest) {
  return startAudioUpload(request);
}

export function PUT(request: NextRequest) {
  return writeReservedAudio(request);
}
