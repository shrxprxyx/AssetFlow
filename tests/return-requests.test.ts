import { describe, it, expect, beforeEach } from "vitest";
import { POST as returnRoute, DELETE as declineRoute } from "@/app/api/allocations/[id]/return/route";
import { prisma } from "@/services/prisma";
import { resetDb, createUser, createAsset } from "./helpers/db";
import { signInAs } from "./helpers/auth";
import { jsonRequest } from "./helpers/http";

// Problem statement: the Employee "initiates return requests" and the Asset
// Manager "approves asset returns and condition check-in notes".

const ctx = (id: number) => ({ params: Promise.resolve({ id: String(id) }) });
async function post(id: number, body: unknown) {
  const res = await returnRoute(jsonRequest(`/api/allocations/${id}/return`, "POST", body), ctx(id));
  return { status: res.status, body: await res.json() };
}
async function decline(id: number) {
  const res = await declineRoute(jsonRequest(`/api/allocations/${id}/return`, "DELETE"), ctx(id));
  return { status: res.status, body: await res.json() };
}

describe("return requests", () => {
  beforeEach(resetDb);

  async function setup() {
    const [manager, holder] = await Promise.all([createUser({ role: "ASSET_MANAGER" }), createUser()]);
    const asset = await createAsset({ status: "ALLOCATED" });
    const allocation = await prisma.allocation.create({
      data: { assetId: asset.id, holderId: holder.id, holderType: "EMPLOYEE", status: "ACTIVE" },
    });
    return { manager, holder, asset, allocation };
  }

  it("a holder's return is only a request: the allocation stays active until a manager approves", async () => {
    const { holder, asset, allocation } = await setup();
    signInAs(holder);

    const res = await post(allocation.id, { condition: "FAIR", returnNotes: "scratched" });
    expect(res.status).toBe(202);

    const after = await prisma.allocation.findUniqueOrThrow({ where: { id: allocation.id } });
    expect(after).toMatchObject({ status: "ACTIVE", requestedCondition: "FAIR", requestedNotes: "scratched" });
    expect(after.returnRequestedAt).not.toBeNull();
    expect((await prisma.asset.findUniqueOrThrow({ where: { id: asset.id } })).status).toBe("ALLOCATED");
  });

  it("a second request is refused while one is waiting", async () => {
    const { holder, allocation } = await setup();
    signInAs(holder);
    await post(allocation.id, { condition: "GOOD" });
    expect((await post(allocation.id, { condition: "GOOD" })).status).toBe(409);
  });

  it("a manager approves by completing the return, which frees the asset", async () => {
    const { holder, manager, asset, allocation } = await setup();
    signInAs(holder);
    await post(allocation.id, { condition: "FAIR" });

    signInAs(manager);
    expect((await post(allocation.id, { condition: "FAIR", returnNotes: "checked" })).status).toBe(200);

    expect((await prisma.allocation.findUniqueOrThrow({ where: { id: allocation.id } })).status).toBe("RETURNED");
    expect((await prisma.asset.findUniqueOrThrow({ where: { id: asset.id } })).status).toBe("AVAILABLE");
  });

  it("a manager can decline; the holder keeps the asset and may ask again", async () => {
    const { holder, manager, allocation } = await setup();
    signInAs(holder);
    await post(allocation.id, { condition: "GOOD" });

    signInAs(manager);
    expect((await decline(allocation.id)).status).toBe(200);
    const after = await prisma.allocation.findUniqueOrThrow({ where: { id: allocation.id } });
    expect(after).toMatchObject({ status: "ACTIVE", returnRequestedAt: null, requestedCondition: null });
    expect((await decline(allocation.id)).status).toBe(409);

    signInAs(holder);
    expect((await post(allocation.id, { condition: "GOOD" })).status).toBe(202);
  });

  it("only a manager can decline", async () => {
    const { holder, allocation } = await setup();
    signInAs(holder);
    await post(allocation.id, { condition: "GOOD" });
    expect((await decline(allocation.id)).status).toBe(403);
  });

  it("notifies the managers of a request, and the holder of a decline", async () => {
    const { holder, manager, allocation } = await setup();
    signInAs(holder);
    await post(allocation.id, { condition: "GOOD" });
    await expect(prisma.notification.count({ where: { userId: manager.id, message: { contains: "return request" } } })).resolves.toBe(1);

    signInAs(manager);
    await decline(allocation.id);
    await expect(prisma.notification.count({ where: { userId: holder.id, message: { contains: "declined" } } })).resolves.toBe(1);
  });
});
