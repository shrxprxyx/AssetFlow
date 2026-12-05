import { describe, it, expect, beforeEach } from "vitest";
import { PATCH as setStatus } from "@/app/api/employees/[id]/status/route";
import { prisma } from "@/services/prisma";
import { resetDb, createUser, createAsset, createDepartment } from "./helpers/db";
import { signInAs } from "./helpers/auth";
import { jsonRequest } from "./helpers/http";

type U = Awaited<ReturnType<typeof createUser>>;
const setTo = async (u: U, status: string) => {
  const res = await setStatus(jsonRequest("/x", "PATCH", { status }), { params: Promise.resolve({ id: String(u.id) }) });
  return { status: res.status, body: await res.json() };
};
const statusOf = async (u: U) => (await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).status;

describe("deactivating a user", () => {
  let admin: U, person: U;

  beforeEach(async () => {
    await resetDb();
    admin = await createUser({ role: "ADMIN" });
    person = await createUser();
    signInAs(admin);
  });

  it("is refused while they hold an asset, and works once it is returned", async () => {
    const asset = await createAsset({ status: "ALLOCATED" });
    const alloc = await prisma.allocation.create({
      data: { assetId: asset.id, holderId: person.id, holderType: "EMPLOYEE", status: "ACTIVE" },
    });

    const refused = await setTo(person, "INACTIVE");
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ error: "user_has_work", assets: 1, tasks: 0 });
    expect(await statusOf(person)).toBe("ACTIVE");

    await prisma.allocation.update({ where: { id: alloc.id }, data: { status: "RETURNED", returnedDate: new Date() } });
    expect((await setTo(person, "INACTIVE")).status).toBe(200);
    expect(await statusOf(person)).toBe("INACTIVE");
  });

  it("is refused while they are the technician on open maintenance", async () => {
    const asset = await createAsset();
    await prisma.maintenanceRequest.create({
      data: { assetId: asset.id, requesterId: admin.id, description: "Broken", status: "APPROVED", technicianId: person.id },
    });

    const refused = await setTo(person, "INACTIVE");

    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ assets: 0, tasks: 1 });
  });

  it("clears their department headship", async () => {
    const dept = await createDepartment("Ops");
    await prisma.department.update({ where: { id: dept.id }, data: { headId: person.id } });

    expect((await setTo(person, "INACTIVE")).status).toBe(200);

    expect((await prisma.department.findUniqueOrThrow({ where: { id: dept.id } })).headId).toBeNull();
  });

  it("reactivating is unaffected", async () => {
    await prisma.user.update({ where: { id: person.id }, data: { status: "INACTIVE" } });
    expect((await setTo(person, "ACTIVE")).status).toBe(200);
  });
});
