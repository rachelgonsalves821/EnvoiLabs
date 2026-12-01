import { NextResponse, type NextRequest } from "next/server";
import { appOrigin, privateHeaders } from "./supabase";

export function reply(status = 200, data: object = { ok: true }) {
  return NextResponse.json(data, { status, headers: privateHeaders });
}

export function failure(status: number) {
  return reply(status, { ok: false });
}

export async function input(request: NextRequest, maxBodyBytes?: number) {
  const origin = appOrigin();
  if (!origin) return { error: 503 } as const;
  if (request.headers.get("origin") !== origin) return { error: 403 } as const;
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") {
    return { error: 415 } as const;
  }
  try {
    let body: unknown;
    if (maxBodyBytes === undefined) {
      body = await request.json();
    } else {
      const declared = request.headers.get("content-length");
      if (declared !== null && (!/^\d+$/u.test(declared) ||
          Number(declared) > maxBodyBytes)) return { error: 413 } as const;
      const reader = request.body?.getReader();
      if (!reader) return { error: 400 } as const;
      const chunks: Uint8Array[] = [];
      let size = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBodyBytes) {
          void reader.cancel().catch(() => undefined);
          return { error: 413 } as const;
        }
        chunks.push(value.slice());
      }
      const bytes = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
      body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    }
    return body && typeof body === "object" && !Array.isArray(body)
      ? { body: body as Record<string, unknown> } as const
      : { error: 400 } as const;
  } catch {
    return { error: 400 } as const;
  }
}

export function providerFailure(error: { status?: number | undefined } | null, fallback: number) {
  if (error?.status === 429) return failure(429);
  return failure(error?.status && error.status < 500 ? fallback : 503);
}
