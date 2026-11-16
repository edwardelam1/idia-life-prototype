import { assertEquals } from "jsr:@std/assert@1";
import { hasActiveHat, retryable } from "./rules.ts";
Deno.test("voting requires any active hat", () => {
  assertEquals(hasActiveHat([]), false);
  assertEquals(hasActiveHat([{ hat_type: "legal_defense" }]), true);
});
Deno.test("endorsement requires that committee's hat", () => {
  assertEquals(hasActiveHat([{ hat_type: "product_xr" }], "legal_defense"), false);
  assertEquals(hasActiveHat([{ hat_type: "legal_defense" }], "legal_defense"), true);
});
Deno.test("only transport/429/5xx retry", () => {
  assertEquals(retryable(0), true);
  assertEquals(retryable(503), true);
  assertEquals(retryable(400), false);
});
