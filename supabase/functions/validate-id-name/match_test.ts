import { assertEquals } from "jsr:@std/assert@1";
import { isAcceptedDocument, matchRequestedName } from "./match.ts";

const joseph = { first_names: ["JOSEPH"], middle_names: ["DANE"], last_names: ["FORTNER"] };

Deno.test("legal first name with last name is allowed", () => {
  assertEquals(matchRequestedName("Joseph", "Fortner", joseph), { ok: true });
});

Deno.test("middle name may be used as the first name", () => {
  assertEquals(matchRequestedName("Dane", "Fortner", joseph), { ok: true });
});

Deno.test("first and middle together are allowed", () => {
  assertEquals(matchRequestedName("Joseph Dane", "Fortner", joseph), { ok: true });
});

Deno.test("a first name not on the ID is refused", () => {
  assertEquals(matchRequestedName("Mike", "Fortner", joseph), { ok: false, reason: "first_name_mismatch" });
});

Deno.test("a last name not on the ID is refused", () => {
  assertEquals(matchRequestedName("Joseph", "Smith", joseph), { ok: false, reason: "last_name_mismatch" });
});

Deno.test("a last name cannot be used as the first name", () => {
  assertEquals(matchRequestedName("Fortner", "Fortner", joseph), { ok: false, reason: "first_name_mismatch" });
});

Deno.test("one of several last names is allowed; suffix, accents and punctuation ignored", () => {
  const legal = { first_names: ["María"], middle_names: [], last_names: ["GARCIA-LOPEZ JR."] };
  assertEquals(matchRequestedName("Maria", "Lopez", legal), { ok: true });
  assertEquals(matchRequestedName("maria", "Garcia Lopez", legal), { ok: true });
  assertEquals(matchRequestedName("Sean", "OBrien", { first_names: ["SEAN"], middle_names: [], last_names: ["O'BRIEN"] }), { ok: true });
});

Deno.test("empty names are refused", () => {
  assertEquals(matchRequestedName(" ", "Fortner", joseph).ok, false);
  assertEquals(matchRequestedName("Joseph", "", joseph).ok, false);
});

Deno.test("only the four US document kinds are accepted", () => {
  assertEquals(isAcceptedDocument("us_drivers_license", true), true);
  assertEquals(isAcceptedDocument("us_state_id", true), true);
  assertEquals(isAcceptedDocument("us_military_id", true), true);
  assertEquals(isAcceptedDocument("us_passport", true), true);
  assertEquals(isAcceptedDocument("us_passport", false), false);
  assertEquals(isAcceptedDocument("other", true), false);
});
