import { beforeEach, expect, it } from "vitest";
import { setActiveLocale } from "../../../packages/i18n/dist/index.js";
import { matrixRoomName } from "../../personal/src/MatrixConversations";
import { feedbackContact } from "../../personal/src/FeedbackAgent";
import { communityHost } from "../../personal/src/community-host";
import { matrixDisplayName } from "../src/renderer/matrix/messages";

const official = { kind: "group", title: "来都来了" } as Parameters<typeof matrixRoomName>[0];
const ordinary = { kind: "group", title: "Weekend plans" } as Parameters<typeof matrixRoomName>[0];

beforeEach(() => setActiveLocale("en"));

it("localizes the official group title only when the caller marks it official", () => {
  expect(matrixRoomName(official, true, true)).toBe("Might as Well");
  expect(matrixRoomName(official)).toBe("来都来了");
  expect(matrixRoomName(ordinary)).toBe("Weekend plans");

  setActiveLocale("ja");
  expect(matrixRoomName(official, true, true)).toBe("来たもん勝ち");
  expect(matrixRoomName(official)).toBe("来都来了");
});

it("localizes the public Matrix host separately from the Bot feedback conversation", () => {
  expect(communityHost.name).toBe("Pile In Feedback Fox");
  expect(feedbackContact.name).toBe("Pile In Bot · Product feedback");
  expect(matrixDisplayName(communityHost.mxid, "Pile In 反馈小助手")).toBe("Pile In Feedback Fox");
  expect(matrixDisplayName("@other:example.org", "Someone")).toBe("Someone");

  setActiveLocale("ja");
  expect(communityHost.name).toBe("Pile In フィードバックのキツネ");
  expect(feedbackContact.name).toBe("Pile In Bot · フィードバック");

  setActiveLocale("zh-Hant");
  expect(communityHost.name).toBe("Pile In 回饋小幫手");
  expect(feedbackContact.name).toBe("Pile In Bot · 產品回饋");

  setActiveLocale("zh-Hans");
  expect(communityHost.name).toBe("Pile In 反馈小助手");
  expect(feedbackContact.name).toBe("Pile In Bot · 产品反馈");
});
