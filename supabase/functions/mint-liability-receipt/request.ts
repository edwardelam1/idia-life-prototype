/** Existing schedulers send metadata; none of it controls queue selection or mint arguments. */
export function validateQueueRequest(body: string): void {
  if (new TextEncoder().encode(body).byteLength > 8192) throw new Error("Request too large");
  const input: unknown = body ? JSON.parse(body) : {};
  if (!input || Array.isArray(input) || typeof input !== "object") throw new Error("Expected a JSON object");
}