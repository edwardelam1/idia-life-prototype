// Alexa request verification (required for certification): every failure is a 400.
//   1. SignatureCertChainUrl: https, s3.amazonaws.com, port 443, path /echo.api/
//   2. certificate chain: in date, SAN echo-api.amazon.com, each cert signed by the next
//   3. Signature-256: RSA-SHA256 over the exact raw body bytes
//   4. request.timestamp within 150 seconds
//   5. applicationId equals this skill
import * as x509 from "npm:@peculiar/x509@1.12.3";

x509.cryptoProvider.set(crypto);

export class AlexaVerificationError extends Error {
  constructor(public code: string, message?: string) {
    super(message ?? code);
  }
}

export const TIMESTAMP_TOLERANCE_MS = 150_000;
const SAN_HOST = "echo-api.amazon.com";
const CHAIN_CACHE = new Map<string, { pem: string; fetchedAt: number }>();
const CHAIN_CACHE_MS = 60 * 60 * 1000;

export function validateCertUrl(raw: string | null): URL {
  if (!raw) throw new AlexaVerificationError("missing_cert_url");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new AlexaVerificationError("invalid_cert_url");
  }
  const ok = url.protocol === "https:" &&
    url.hostname.toLowerCase() === "s3.amazonaws.com" &&
    (url.port === "" || url.port === "443") &&
    url.pathname.startsWith("/echo.api/");
  if (!ok) throw new AlexaVerificationError("invalid_cert_url");
  return url;
}

async function defaultFetchPem(url: string): Promise<string> {
  const cached = CHAIN_CACHE.get(url);
  if (cached && Date.now() - cached.fetchedAt < CHAIN_CACHE_MS) return cached.pem;
  const res = await fetch(url, { redirect: "error" });
  if (!res.ok) {
    await res.body?.cancel();
    throw new AlexaVerificationError("cert_download_failed", `status ${res.status}`);
  }
  const pem = await res.text();
  CHAIN_CACHE.set(url, { pem, fetchedAt: Date.now() });
  return pem;
}

export interface VerifyInput {
  certUrl: string | null;
  signature: string | null;
  rawBody: Uint8Array;
  skillId: string;
  now?: Date;
  fetchPem?: (url: string) => Promise<string>;
}

// deno-lint-ignore no-explicit-any
export async function verifyAlexaRequest(input: VerifyInput): Promise<any> {
  const now = input.now ?? new Date();
  const url = validateCertUrl(input.certUrl);
  if (!input.signature) throw new AlexaVerificationError("missing_signature");

  let pem: string;
  try {
    pem = await (input.fetchPem ?? defaultFetchPem)(url.toString());
  } catch (error) {
    if (error instanceof AlexaVerificationError) throw error;
    throw new AlexaVerificationError("cert_download_failed", (error as Error).message);
  }

  const blocks = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? [];
  if (blocks.length < 2) throw new AlexaVerificationError("invalid_cert_chain", "chain needs a signing cert and an issuer");
  let certs: x509.X509Certificate[];
  try {
    certs = blocks.map((block) => new x509.X509Certificate(block));
  } catch {
    throw new AlexaVerificationError("invalid_cert_chain", "unparseable certificate");
  }

  for (const cert of certs) {
    if (now < cert.notBefore || now > cert.notAfter) throw new AlexaVerificationError("cert_expired");
  }

  const san = certs[0].getExtension(x509.SubjectAlternativeNameExtension);
  const sanOk = !!san && san.names.items.some((n) => n.type === "dns" && n.value.toLowerCase() === SAN_HOST);
  if (!sanOk) throw new AlexaVerificationError("cert_san_mismatch");

  for (let i = 0; i < certs.length - 1; i++) {
    const signedByNext = certs[i].issuer === certs[i + 1].subject &&
      await certs[i].verify({ publicKey: certs[i + 1].publicKey, signatureOnly: true }).catch(() => false);
    if (!signedByNext) throw new AlexaVerificationError("invalid_cert_chain", "broken chain signature");
  }

  let signatureBytes: Uint8Array;
  try {
    signatureBytes = Uint8Array.from(atob(input.signature), (c) => c.charCodeAt(0));
  } catch {
    throw new AlexaVerificationError("invalid_signature");
  }
  const key = await certs[0].publicKey.export({ name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, ["verify"]);
  const valid = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5", key, signatureBytes as BufferSource, input.rawBody as BufferSource,
  );
  if (!valid) throw new AlexaVerificationError("invalid_signature");

  // deno-lint-ignore no-explicit-any
  let body: any;
  try {
    body = JSON.parse(new TextDecoder().decode(input.rawBody));
  } catch {
    throw new AlexaVerificationError("invalid_body");
  }

  const stamp = Date.parse(String(body?.request?.timestamp ?? ""));
  if (!Number.isFinite(stamp) || Math.abs(now.getTime() - stamp) > TIMESTAMP_TOLERANCE_MS) {
    throw new AlexaVerificationError("stale_timestamp");
  }

  const applicationId = body?.context?.System?.application?.applicationId ?? body?.session?.application?.applicationId;
  if (!applicationId || applicationId !== input.skillId) throw new AlexaVerificationError("application_id_mismatch");

  return body;
}
