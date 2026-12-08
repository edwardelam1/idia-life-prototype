import { test } from "node:test";
import assert from "node:assert/strict";
import { selectDisplayPools } from "./grantPoolLocations";

const LOUISVILLE = "0x8a0D07b6133247B9d35010646A2E684cFd9875ce";
const FRANKFORT = "0xA6469bB7a7269724225bbB81513E0E901Fb59659";

test("only City-State-Country pools are shown, once each, never coordinates", () => {
  const shown = selectDisplayPools([
    ["Louisville, KY", LOUISVILLE],
    ["38.255019547859725, -85.74050107264043", "0x180aa626Fb9df13994890296b2313A0de555954B"],
    ["Louisville-KY-US", LOUISVILLE],
    ["Louisville-KY-US", LOUISVILLE.toLowerCase()],
    ["Frankfort-KY-US", FRANKFORT],
  ]);
  assert.deepEqual(shown, [
    ["Louisville-KY-US", LOUISVILLE],
    ["Frankfort-KY-US", FRANKFORT],
  ]);
});
