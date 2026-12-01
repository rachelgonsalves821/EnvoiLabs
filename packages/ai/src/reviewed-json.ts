/** Stable JSON bytes for restricted reviewer item and receipt digests.
 * String values retain their exact Unicode bytes; object insertion order does not. */
export function reviewedJson(value: unknown): string {
  const encode = (item: unknown): string => {
    if (item === null || typeof item === "string" || typeof item === "boolean")
      return JSON.stringify(item);
    if (typeof item === "number" && Number.isFinite(item))
      return JSON.stringify(item);
    if (Array.isArray(item)) return `[${item.map(encode).join(",")}]`;
    if (item && typeof item === "object") {
      const fields = Object.entries(item).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
      if (fields.some(([, entry]) => entry === undefined))
        throw new Error("Undefined reviewer JSON field");
      return `{${fields.map(([key, entry]) => `${JSON.stringify(key)}:${encode(entry)}`).join(",")}}`;
    }
    throw new Error("Unsupported reviewer JSON value");
  };
  return encode(value);
}
