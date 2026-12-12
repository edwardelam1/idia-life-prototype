// Shared helpers for the Alexa data source (OAuth, hashing, vault encryption).
// Nothing here logs a token, an Amazon account id or reminder text.
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { getServiceKey, serviceClientOptions } from "./serviceKey.ts";

export { corsHeaders };

export const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", ...extra },
  });

/**
 * Canonical Alexa secret names. Every Alexa function reads these exact names
 * through readConfig; there are no aliases.
 */
export const ALEXA_OPTIONAL_SECRETS = ["ALEXA_SKILL_STAGE", "ALEXA_SKILL_LINK_REDIRECT_URI", "ALEXA_PKCE"] as const;

/**
 * Validates the secrets a function needs. Logs presence only (never a value)
 * and returns the names that are absent so callers can answer with them.
 */
export function readConfig<T extends string>(tag: string, names: readonly T[]) {
  console.info(`[ALEXA_CONFIG][BEGIN: ValidateEnv] fn=${tag}`);
  const values = {} as Record<T, string>;
  const missing: T[] = [];
  const presence: Record<string, boolean> = {};
  for (const name of names) {
    const value = Deno.env.get(name)?.trim();
    presence[name] = !!value;
    if (value) values[name] = value;
    else missing.push(name);
  }
  const optional: Record<string, boolean> = {};
  for (const name of ALEXA_OPTIONAL_SECRETS) optional[name] = !!Deno.env.get(name)?.trim();
  console.info(
    `[ALEXA_CONFIG][TRACE: ValidateEnv] fn=${tag} required=${JSON.stringify(presence)} optional=${JSON.stringify(optional)}`,
  );
  if (missing.length) {
    console.error("--- BEGIN ERROR HANDLING ---");
    console.error(`[ALEXA_CONFIG][ERROR: ValidateEnv] fn=${tag} missing=${JSON.stringify(missing)}`);
    console.error("--- END ERROR HANDLING ---");
  }
  console.info(`[ALEXA_CONFIG][END: ValidateEnv] fn=${tag} ok=${missing.length === 0}`);
  return { values, missing };
}

/** The response for absent secrets: always names them, never a blind "not set up". */
export function configError(tag: string, missing: string[]) {
  return json({
    error: "alexa_not_configured",
    function: tag,
    missing,
    message: `Missing secret${missing.length === 1 ? "" : "s"}: ${missing.join(", ")}`,
  }, 503);
}

// deno-lint-ignore no-explicit-any
export function serviceClient(): any {
  const key = getServiceKey();
  return createClient(Deno.env.get("SUPABASE_URL") ?? "", key, {
    auth: { persistSession: false },
    ...serviceClientOptions(key),
  });
}

/** True when the caller presented one of this project's server keys. */
export function isServiceCaller(req: Request): boolean {
  const presented = [
    req.headers.get("apikey") ?? "",
    (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim(),
  ].filter(Boolean);
  const keys = [Deno.env.get("IDIA_SECRET_KEY"), Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")]
    .filter((k): k is string => !!k);
  return presented.some((p) => keys.some((k) => timingSafeEqual(p, k)));
}

// deno-lint-ignore no-explicit-any
export async function requireUser(req: Request, supabase: any): Promise<{ id: string } | null> {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return null;
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data?.user?.id) return null;
  return { id: data.user.id };
}

const encoder = new TextEncoder();

export function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function randomToken(byteLength = 32): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(byteLength)));
}

export async function pkceChallenge(verifier: string): Promise<string> {
  return base64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(verifier))));
}

export function timingSafeEqual(a: string, b: string): boolean {
  const x = encoder.encode(a);
  const y = encoder.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

function vaultKey(): string {
  const key = Deno.env.get("ALEXA_VAULT_KEY");
  if (!key) throw new Error("ALEXA_VAULT_KEY is not configured");
  return key;
}

/** Peppered one-way hash; `purpose` keeps hashes of different things apart. */
export async function hmacHex(purpose: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw", encoder.encode(vaultKey()), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, encoder.encode(`${purpose}:${value}`));
  return Array.from(new Uint8Array(mac)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function aesKey(): Promise<CryptoKey> {
  const material = await crypto.subtle.digest("SHA-256", encoder.encode(`enc:${vaultKey()}`));
  return crypto.subtle.importKey("raw", material, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function encryptText(plain: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(), encoder.encode(plain)),
  );
  const packed = new Uint8Array(iv.length + cipher.length);
  packed.set(iv);
  packed.set(cipher, iv.length);
  return base64Url(packed);
}

export async function decryptText(packed: string): Promise<string> {
  const b64 = packed.replace(/-/g, "+").replace(/_/g, "/");
  const bytes = Uint8Array.from(atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4)), (c) => c.charCodeAt(0));
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: bytes.slice(0, 12) }, await aesKey(), bytes.slice(12),
  );
  return new TextDecoder().decode(plain);
}

export const DEFAULT_ALEXA_API_ENDPOINT = "https://api.amazonalexa.com";
const ALEXA_API_HOSTS = new Set(["api.amazonalexa.com", "api.eu.amazonalexa.com", "api.fe.amazonalexa.com"]);

/** Only Amazon's three regional API hosts are ever called. */
export function alexaApiEndpoint(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw) return null;
  try {
    const url = new URL(raw.includes("://") ? raw : `https://${raw}`);
    if (url.protocol !== "https:" || !ALEXA_API_HOSTS.has(url.hostname.toLowerCase())) return null;
    return `https://${url.hostname.toLowerCase()}`;
  } catch {
    return null;
  }
}

export const LWA_TOKEN_URL = "https://api.amazon.com/auth/o2/token";
export const ACCESS_TOKEN_TTL_SEC = 3600;
