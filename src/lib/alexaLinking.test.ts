import { test } from "node:test";
import assert from "node:assert/strict";
import { alexaDeepLink, parseAlexaCallback } from "./alexaLinkParams.ts";

test("reads code and state from the return address", () => {
  assert.deepEqual(parseAlexaCallback("?code=abc&state=xyz"), {
    code: "abc", state: "xyz", error: "", errorDescription: "",
  });
  assert.deepEqual(parseAlexaCallback("idialife://alexa-callback?error=access_denied&error_description=No"), {
    code: "", state: "", error: "access_denied", errorDescription: "No",
  });
});

test("forwards the same values to the app link", () => {
  const link = alexaDeepLink({ code: "a b", state: "s/1" });
  assert.equal(link.startsWith("idialife://alexa-callback?"), true);
  const parsed = parseAlexaCallback(link);
  assert.equal(parsed.code, "a b");
  assert.equal(parsed.state, "s/1");
});
