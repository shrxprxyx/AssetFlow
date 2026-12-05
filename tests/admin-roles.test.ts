import { describe, it, expect, beforeEach } from "vitest";
import { POST as promote } from "@/app/api/employees/[id]/promote/route";
import { prisma } from "@/services/prisma";
import { resetDb, createUser } from "./helpers/db";
import { signInAs } from "./helpers/auth";
import { jsonRequest } from "./helpers/http";

type U = Awaited<ReturnType<typeof createUser>>;
const setRole = async (target: U, role: string) => {
  const res = await promote(jsonRequest("/x", "POST", { role }), { params: Promise.resolve({ id: String(target.id) }) });
  return { status: res.status, body: await res.json() };
};
const roleOf = async (u: U) => (await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).role;

describe("making and removing Admins", () => {
  let admin: U, other: U, employee: U;

  beforeEach(async () => {
    await resetDb();
    admin = await createUser({ role: "ADMIN" });
    other = await createUser({ role: "ADMIN" });
    employee = await createUser();
    signInAs(admin);
  });

  it("an Admin can make another user an Admin, and can demote another Admin", async () => {
    expect((await setRole(employee, "ADMIN")).status).toBe(200);
    expect(await roleOf(employee)).toBe("ADMIN");

    expect((await setRole(other, "EMPLOYEE")).status).toBe(200);
    expect(await roleOf(other)).toBe("EMPLOYEE");
    expect(await prisma.activityLog.count({ where: { action: "role_changed" } })).toBe(2);
  });

  it("nobody can change their own role, so an Admin always remains", async () => {
    expect((await setRole(admin, "EMPLOYEE")).status).toBe(400);
    expect(await roleOf(admin)).toBe("ADMIN");
  });

  it("only Admins can do it", async () => {
    signInAs(await createUser({ role: "ASSET_MANAGER" }));
    expect((await setRole(employee, "ADMIN")).status).toBe(403);
    expect(await roleOf(employee)).toBe("EMPLOYEE");
  });
});
