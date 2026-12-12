import { expect, it } from "vitest";
import { groupHints } from "../../personal/src/group-hints";

it("distinguishes same-name groups even when six characters collide, regardless of recency", () => {
  const rooms = [
    { id: "room_1ab012345", title: " Weekend " },
    { id: "room_2bb012345", title: "weekend" },
    { id: "room_3ab012345", title: "Elsewhere" },
  ];
  const hints = groupHints(rooms);
  expect(hints).toEqual(new Map([["room_1ab012345", "ab012345"], ["room_2bb012345", "bb012345"]]));
  expect(groupHints([...rooms].reverse())).toEqual(hints);
  expect(groupHints([rooms[0]!, rooms[0]!]).size).toBe(0);
});
