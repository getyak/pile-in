import { beforeEach, expect, it } from "vitest";
import { setActiveLocale } from "../../../packages/i18n/dist/index.js";
import { matrixRoomName } from "../../personal/src/MatrixConversations";

const official = { kind: "group", title: "来都来了" } as Parameters<typeof matrixRoomName>[0];
const ordinary = { kind: "group", title: "Weekend plans" } as Parameters<typeof matrixRoomName>[0];

beforeEach(() => setActiveLocale("en"));

it("localizes the official group title only when the caller marks it official", () => {
  expect(matrixRoomName(official, true, true)).toBe("Since You're Here");
  expect(matrixRoomName(official)).toBe("来都来了");
  expect(matrixRoomName(ordinary)).toBe("Weekend plans");

  setActiveLocale("ja");
  expect(matrixRoomName(official, true, true)).toBe("来たからには");
  expect(matrixRoomName(official)).toBe("来都来了");
});
