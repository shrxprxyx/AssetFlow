import { describe, it, expect } from "vitest";
import { toCsvValue } from "@/utils/csv";

describe("toCsvValue", () => {
  it("leaves plain text and numbers alone", () => {
    expect(toCsvValue("Laptop")).toBe("Laptop");
    expect(toCsvValue(42)).toBe("42");
    expect(toCsvValue(-5)).toBe("-5");
  });

  it("quotes commas, quotes and line breaks", () => {
    expect(toCsvValue("Desk, large")).toBe('"Desk, large"');
    expect(toCsvValue('15" monitor')).toBe('"15"" monitor"');
    expect(toCsvValue("line one\nline two")).toBe('"line one\nline two"');
    expect(toCsvValue("a\r\nb")).toBe('"a\r\nb"');
  });

  it("stops text from running as a spreadsheet formula", () => {
    expect(toCsvValue("=SUM(A1:A9)")).toBe("'=SUM(A1:A9)");
    expect(toCsvValue("+1")).toBe("'+1");
    expect(toCsvValue("-2+3")).toBe("'-2+3");
    expect(toCsvValue("@cmd")).toBe("'@cmd");
    expect(toCsvValue('=HYPERLINK("x","y")')).toBe('"\'=HYPERLINK(""x"",""y"")"');
  });
});
