import { assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import * as x509 from "npm:@peculiar/x509@1.12.3";
import { AlexaVerificationError, validateCertUrl, verifyAlexaRequest } from "./verify.ts";

const ALG = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256", publicExponent: new Uint8Array([1, 0, 1]), modulusLength: 2048 };
const SKILL = "amzn1.ask.skill.test";
const URL_OK = "https://s3.amazonaws.com/echo.api/echo-api-cert.pem";
const NOW = new Date("2026-12-11T19:15:00Z");

async function chain(san = "echo-api.amazon.com", notAfter = new Date("2027-12-01T00:00:00Z")) {
  const rootKeys = await crypto.subtle.generateKey(ALG, true, ["sign", "verify"]);
  const leafKeys = await crypto.subtle.generateKey(ALG, true, ["sign", "verify"]);
  const notBefore = new Date("2026-01-01T00:00:00Z");
  const root = await x509.X509CertificateGenerator.createSelfSigned({
    serialNumber: "01", name: "CN=Test Root", notBefore, notAfter: new Date("2030-01-01T00:00:00Z"),
    signingAlgorithm: ALG, keys: rootKeys,
  });
  const leaf = await x509.X509CertificateGenerator.create({
    serialNumber: "02", subject: "CN=echo-api.amazon.com", issuer: root.subject, notBefore, notAfter,
    signingAlgorithm: ALG, publicKey: leafKeys.publicKey, signingKey: rootKeys.privateKey,
    extensions: [new x509.SubjectAlternativeNameExtension([{ type: "dns", value: san }])],
  });
  return { pem: `${leaf.toString("pem")}\n${root.toString("pem")}`, leafPem: leaf.toString("pem"), leafKeys };
}

async function signed(leafKey: CryptoKey, overrides: Record<string, unknown> = {}) {
  const body = {
    version: "1.0",
    context: { System: { application: { applicationId: SKILL } } },
    request: { type: "LaunchRequest", timestamp: "2026-12-11T19:15:00Z" },
    ...overrides,
  };
  const rawBody = new TextEncoder().encode(JSON.stringify(body));
  const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", leafKey, rawBody));
  return { rawBody, signature: btoa(String.fromCharCode(...sig)) };
}

const code = async (p: Promise<unknown>) => (await assertRejects(() => p, AlexaVerificationError)).code;

Deno.test("certificate URL must be Amazon's https echo.api path", () => {
  assertEquals(validateCertUrl("https://s3.amazonaws.com:443/echo.api/../echo.api/cert.pem").pathname, "/echo.api/cert.pem");
  for (const bad of [
    "http://s3.amazonaws.com/echo.api/cert.pem",
    "https://evil.example.com/echo.api/cert.pem",
    "https://s3.amazonaws.com:8443/echo.api/cert.pem",
    "https://s3.amazonaws.com/EcHo.aPi/cert.pem",
    "https://s3.amazonaws.com/echo.api/../other/cert.pem",
  ]) {
    let rejected = false;
    try { validateCertUrl(bad); } catch { rejected = true; }
    assertEquals(rejected, true, bad);
  }
});

Deno.test("a correctly signed request from this skill is accepted", async () => {
  const c = await chain();
  const s = await signed(c.leafKeys.privateKey);
  const body = await verifyAlexaRequest({ certUrl: URL_OK, ...s, skillId: SKILL, now: NOW, fetchPem: () => Promise.resolve(c.pem) });
  assertEquals(body.request.type, "LaunchRequest");
});

Deno.test("tampering, staleness, wrong skill and bad certificates are all rejected", async () => {
  const c = await chain();
  const s = await signed(c.leafKeys.privateKey);
  const base = { certUrl: URL_OK, skillId: SKILL, now: NOW, fetchPem: () => Promise.resolve(c.pem) };

  const tampered = new Uint8Array(s.rawBody);
  tampered[tampered.length - 2] ^= 1;
  assertEquals(await code(verifyAlexaRequest({ ...base, signature: s.signature, rawBody: tampered })), "invalid_signature");
  assertEquals(await code(verifyAlexaRequest({ ...base, ...s, signature: null })), "missing_signature");
  assertEquals(await code(verifyAlexaRequest({ ...base, ...s, now: new Date(NOW.getTime() + 151_000) })), "stale_timestamp");
  assertEquals(await code(verifyAlexaRequest({ ...base, ...s, skillId: "amzn1.ask.skill.other" })), "application_id_mismatch");
  assertEquals(await code(verifyAlexaRequest({ ...base, ...s, now: new Date("2028-01-01T00:00:00Z") })), "cert_expired");
  assertEquals(await code(verifyAlexaRequest({ ...base, ...s, fetchPem: () => Promise.resolve(c.leafPem) })), "invalid_cert_chain");

  const wrongSan = await chain("evil.example.com");
  const s2 = await signed(wrongSan.leafKeys.privateKey);
  assertEquals(await code(verifyAlexaRequest({ ...base, ...s2, fetchPem: () => Promise.resolve(wrongSan.pem) })), "cert_san_mismatch");

  // Leaf paired with an unrelated root: chain signature must fail.
  const other = await chain();
  const mixed = `${c.leafPem}\n${other.pem.split("-----END CERTIFICATE-----")[1]}-----END CERTIFICATE-----`;
  assertEquals(await code(verifyAlexaRequest({ ...base, ...s, fetchPem: () => Promise.resolve(mixed) })), "invalid_cert_chain");
});
