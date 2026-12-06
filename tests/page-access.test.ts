import { describe, it, expect } from "vitest";
import { canOpenPage } from "@/utils/pageAccess";

describe("canOpenPage", () => {
  it("lets everyone open the shared pages", () => {
    for (const role of ["ADMIN", "ASSET_MANAGER", "DEPARTMENT_HEAD", "EMPLOYEE"]) {
      for (const path of ["/dashboard", "/assets", "/allocations", "/bookings", "/activity"]) {
        expect(canOpenPage(path, role)).toBe(true);
      }
    }
  });

  it("keeps reports to Admin and Asset Manager", () => {
    expect(canOpenPage("/reports", "ADMIN")).toBe(true);
    expect(canOpenPage("/reports", "ASSET_MANAGER")).toBe(true);
    expect(canOpenPage("/reports", "DEPARTMENT_HEAD")).toBe(false);
    expect(canOpenPage("/reports", "EMPLOYEE")).toBe(false);
  });

  it("keeps audits to the three manager roles, including a single cycle's page", () => {
    expect(canOpenPage("/audits", "DEPARTMENT_HEAD")).toBe(true);
    expect(canOpenPage("/audits/12", "DEPARTMENT_HEAD")).toBe(true);
    expect(canOpenPage("/audits", "EMPLOYEE")).toBe(false);
    expect(canOpenPage("/audits/12", "EMPLOYEE")).toBe(false);
  });

  it("keeps organization setup to Admin", () => {
    expect(canOpenPage("/org-setup", "ADMIN")).toBe(true);
    expect(canOpenPage("/org-setup", "ASSET_MANAGER")).toBe(false);
  });

  it("does not match a page that merely starts with the same letters", () => {
    expect(canOpenPage("/reportsfoo", "EMPLOYEE")).toBe(true);
  });
});
