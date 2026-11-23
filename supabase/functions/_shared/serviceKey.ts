/** Prefer the project's current secret key; retain legacy deployments. */
export function getServiceKey(read = (name: string) => Deno.env.get(name)): string {
  return read("IDIA_SECRET_KEY") ?? read("SUPABASE_SERVICE_ROLE_KEY") ?? "";
}

// supabase-js historically copies its API key into Authorization. Opaque
// secret keys belong in apikey only; never strip a real user's JWT.
export function serviceClientOptions(key: string) {
  return { global: { fetch: (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    if (key.startsWith("sb_secret_") && headers.get("Authorization") === `Bearer ${key}`) {
      headers.delete("Authorization");
    }
    headers.set("apikey", key);
    return fetch(input, { ...init, headers });
  } } };
}

export function isServiceRequest(req: Request, key: string): boolean {
  if (!key) return false;
  return req.headers.get("apikey") === key || req.headers.get("Authorization") === `Bearer ${key}`;
}