import { describe, expect, it } from "vitest";
import { dateTimeFormat, numberFormat } from "../src/format.js";

const at = new Date(2026, 11, 8, 14, 5);

describe("dateTimeFormat", () => {
  it("formats in the language it is given", () => {
    expect(dateTimeFormat("ja", { hour: "2-digit", minute: "2-digit" }).format(at)).toBe("14:05");
    expect(dateTimeFormat("ja", { dateStyle: "long" }).format(at)).toBe("2026年12月8日");
    expect(dateTimeFormat("en", { dateStyle: "long" }).format(at)).toContain("December");
  });

  it("reuses one formatter per language and option set", () => {
    expect(dateTimeFormat("en", { hour: "2-digit" })).toBe(dateTimeFormat("en", { hour: "2-digit" }));
    expect(dateTimeFormat("en", { hour: "2-digit" })).not.toBe(dateTimeFormat("ja", { hour: "2-digit" }));
  });
});

describe("numberFormat", () => {
  it("groups digits the way the language does", () => {
    expect(numberFormat("en").format(12345.6)).toBe("12,345.6");
    expect(numberFormat("ja").format(12345.6)).toBe("12,345.6");
  });
});
