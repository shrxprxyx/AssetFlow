import { describe, it, expect, beforeEach } from "vitest";
import type { Role } from "@prisma/client";
import { GET as listAssets } from "@/app/api/assets/route";
import { GET as getAsset } from "@/app/api/assets/[id]/route";
import { GET as assetHistory } from "@/app/api/assets/[id]/history/route";
import { prisma } from "@/services/prisma";
import { resetDb, createUser, createAsset, createDepartment } from "./helpers/db";
import { signInAs } from "./helpers/auth";
import { call, jsonRequest } from "./helpers/http";

// The README gives each role a view of assets: an Employee sees the assets they
// hold, a Department Head sees their department's, Admin and Asset Manager see all.

async function byId(handler: typeof getAsset, id: number, suffix = "") {
  const res = await handler(jsonRequest(`/api/assets/${id}${suffix}`, "GET"), {
    params: Promise.resolve({ id: String(id) }),
  });
  return res.status;
}

async function world() {
  const [deptA, deptB] = await Promise.all([createDepartment("Dept A"), createDepartment("Dept B")]);
  const [admin, manager, head, mine, colleague, other] = await Promise.all([
    createUser({ role: "ADMIN" }),
    createUser({ role: "ASSET_MANAGER" }),
    createUser({ role: "DEPARTMENT_HEAD", departmentId: deptA.id }),
    createUser({ departmentId: deptA.id }),
    createUser({ departmentId: deptA.id }),
    createUser({ departmentId: deptB.id }),
  ]);

  const hold = (assetId: number, holderId: number) =>
    prisma.allocation.create({ data: { assetId, holderId, holderType: "EMPLOYEE", status: "ACTIVE" } });

  const heldByMine = await createAsset({ status: "ALLOCATED", name: "Held by me" });
  const heldByColleague = await createAsset({ status: "ALLOCATED", name: "Held by colleague" });
  const heldByOther = await createAsset({ status: "ALLOCATED", name: "Held by other dept" });
  const stock = await createAsset({ status: "AVAILABLE", name: "Free stock" });
  const ownedByA = await createAsset({ status: "UNDER_MAINTENANCE", name: "Owned by A" });
  const ownedByB = await createAsset({ status: "UNDER_MAINTENANCE", name: "Owned by B" });
  await hold(heldByMine.id, mine.id);
  await hold(heldByColleague.id, colleague.id);
  await hold(heldByOther.id, other.id);
  await prisma.asset.update({ where: { id: ownedByA.id }, data: { departmentId: deptA.id } });
  await prisma.asset.update({ where: { id: ownedByB.id }, data: { departmentId: deptB.id } });

  return {
    users: { admin, manager, head, mine, colleague, other },
    assets: { heldByMine, heldByColleague, heldByOther, stock, ownedByA, ownedByB },
  };
}

const namesFor = async (query = "") => {
  const res = await call(listAssets, "GET", `/api/assets${query}`);
  expect(res.status).toBe(200);
  return { names: (res.body.data as { name: string }[]).map((a) => a.name).sort(), total: res.body.total as number };
};

describe("which assets each role can see", () => {
  beforeEach(resetDb);

  it("shows an Employee only the assets they hold", async () => {
    const { users } = await world();
    signInAs(users.mine);

    const { names, total } = await namesFor();
    expect(names).toEqual(["Held by me"]);
    expect(total).toBe(1);
  });

  it("shows a Department Head their department's assets and the stock they can hand out", async () => {
    const { users } = await world();
    signInAs(users.head);

    const { names } = await namesFor();
    // held by people in the department, owned by the department, and free stock.
    expect(names).toEqual(["Free stock", "Held by colleague", "Held by me", "Owned by A"]);
    expect(names).not.toContain("Held by other dept");
    expect(names).not.toContain("Owned by B");
  });

  it.each<Role>(["ADMIN", "ASSET_MANAGER"])("shows %s every asset", async (role) => {
    const { users } = await world();
    signInAs(role === "ADMIN" ? users.admin : users.manager);

    const { total } = await namesFor();
    expect(total).toBe(6);
  });

  it("does not let a search or filter reach outside what the person may see", async () => {
    const { users } = await world();
    signInAs(users.mine);

    expect((await namesFor("?q=Held%20by%20other")).names).toEqual([]);
    expect((await namesFor("?name=Owned")).names).toEqual([]);
    expect((await namesFor("?status=ALLOCATED")).names).toEqual(["Held by me"]);
  });

  it("returns 404 for the detail of an asset the person may not see, and 200 for their own", async () => {
    const { users, assets } = await world();
    signInAs(users.mine);

    expect(await byId(getAsset, assets.heldByMine.id)).toBe(200);
    expect(await byId(getAsset, assets.heldByOther.id)).toBe(404);
    expect(await byId(getAsset, assets.heldByColleague.id)).toBe(404);
  });

  it("applies the same rule to an asset's history", async () => {
    const { users, assets } = await world();
    signInAs(users.mine);

    expect(await byId(assetHistory, assets.heldByMine.id, "/history")).toBe(200);
    expect(await byId(assetHistory, assets.heldByOther.id, "/history")).toBe(404);
  });

  it("lets a Department Head open an asset in their department but not another department's", async () => {
    const { users, assets } = await world();
    signInAs(users.head);

    expect(await byId(getAsset, assets.heldByColleague.id)).toBe(200);
    expect(await byId(getAsset, assets.ownedByA.id)).toBe(200);
    expect(await byId(getAsset, assets.stock.id)).toBe(200);
    expect(await byId(getAsset, assets.ownedByB.id)).toBe(404);
    expect(await byId(getAsset, assets.heldByOther.id)).toBe(404);
  });

  it("still lets Admin and Asset Manager open any asset", async () => {
    const { users, assets } = await world();
    for (const user of [users.admin, users.manager]) {
      signInAs(user);
      expect(await byId(getAsset, assets.heldByOther.id)).toBe(200);
      expect(await byId(assetHistory, assets.ownedByB.id, "/history")).toBe(200);
    }
  });
});
