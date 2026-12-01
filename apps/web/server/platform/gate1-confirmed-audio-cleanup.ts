import { isGate1AudioStoragePath } from "./gate1-orphan-audio";

const batchSize = 50;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

type DeletionClaim = {
  audio_object_id: string;
  lease_id: string;
  storage_path: string;
};

type ConfirmedCleanup = {
  // Claims come from a committed deletion decision. A later consent grant does not revive the object.
  claim(limit: number): PromiseLike<{ data: unknown; error: unknown }>;
  remove(path: string): PromiseLike<{ error: unknown }>;
  exists(path: string): PromiseLike<{ data: unknown; error: unknown }>;
  finish(claim: DeletionClaim): PromiseLike<{ data: unknown; error: unknown }>;
};

type PrivateAudioBucket = {
  remove(paths: string[]): PromiseLike<{ error: unknown }>;
  list(folder: string, options: { search: string; limit: number }): PromiseLike<{ data: unknown; error: unknown }>;
};

export function createGate1ConfirmedAudioStoragePorts(bucket: PrivateAudioBucket) {
  return {
    remove(path: string) {
      if (!isGate1AudioStoragePath(path)) throw new Error("Invalid Gate 1 confirmed audio path.");
      return bucket.remove([path]);
    },
    async exists(path: string) {
      if (!isGate1AudioStoragePath(path)) throw new Error("Invalid Gate 1 confirmed audio path.");
      const folder = path.slice(0, 36);
      const name = path.slice(37);
      const result = await bucket.list(folder, { search: name, limit: 2 });
      if (result.error || !Array.isArray(result.data))
        return { data: null, error: new Error("Gate 1 confirmed audio presence could not be verified.") };
      if (result.data.some((entry: unknown) => !!entry && typeof entry === "object" && "name" in entry && entry.name === name))
        return { data: true, error: null };
      if (result.data.length === 0) return { data: false, error: null };
      return { data: null, error: new Error("Gate 1 confirmed audio presence could not be verified.") };
    },
  };
}

function isClaim(value: unknown): value is DeletionClaim {
  if (typeof value !== "object" || value === null ||
    !("audio_object_id" in value) || !("lease_id" in value) || !("storage_path" in value)) return false;
  return typeof value.audio_object_id === "string" && value.audio_object_id.length === 36 && uuid.test(value.audio_object_id)
    && typeof value.lease_id === "string" && value.lease_id.length === 36 && uuid.test(value.lease_id)
    && isGate1AudioStoragePath(value.storage_path) && value.storage_path.slice(37) === value.audio_object_id;
}

export async function runGate1ConfirmedAudioCleanup(cleanup: ConfirmedCleanup) {
  let data: unknown;
  try {
    const response = await cleanup.claim(batchSize);
    if (!response.error) data = response.data;
  } catch {
    // The task reports counts only. Storage paths and provider errors belong in the private service.
  }
  if (!Array.isArray(data) || data.length > batchSize || !data.every(isClaim) ||
    new Set(data.map((claim) => claim.audio_object_id)).size !== data.length) {
    throw new Error("Gate 1 confirmed audio claims failed.");
  }

  let verified = 0;
  for (const claim of data) {
    try {
      await cleanup.remove(claim.storage_path);
    } catch {
      // A previous attempt may have already removed the object.
    }
    try {
      const object = await cleanup.exists(claim.storage_path);
      if (object.error || object.data !== false) continue;
      const result = await cleanup.finish(claim);
      if (!result.error && result.data === true) verified += 1;
    } catch {
      // An expired lease or ambiguous reply leaves the durable claim eligible for retry.
    }
  }
  return { claimed: data.length, verified, pending: data.length - verified };
}
