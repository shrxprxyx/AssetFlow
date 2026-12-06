import { describe, it, expect, beforeEach } from "vitest";
import { GET as records } from "@/app/api/assets/[id]/records/route";
import { prisma } from "@/services/prisma";
import { resetDb, createUser, createAsset } from "./helpers/db";
import { signInAs } from "./helpers/auth";
import { jsonRequest } from "./helpers/http";

// Screen 4 of the problem statement: per-asset history is the allocation
// history plus the maintenance history.

async function get(id: number) {
  const res = await records(jsonRequest(`/api/assets/${id}/records`, "GET"), {
    params: Promise.resolve({ id: String(id) }),
  });
  return { status: res.status, body: await res.json() };
}

describe("GET /api/assets/:id/records", () => {
  beforeEach(resetDb);

  async function setup() {
    const [manager, holder, stranger] = await Promise.all([
      createUser({ role: "ASSET_MANAGER" }),
      createUser(),
      createUser(),
    ]);
    const asset = await createAsset({ status: "ALLOCATED" });
    await prisma.allocation.create({
      data: { assetId: asset.id, holderId: holder.id, holderType: "EMPLOYEE", status: "RETURNED", returnedDate: new Date(), returnCondition: "FAIR", returnNotes: "scratched" },
    });
    await prisma.allocation.create({
      data: { assetId: asset.id, holderId: holder.id, holderType: "EMPLOYEE", status: "ACTIVE" },
    });
    await prisma.maintenanceRequest.create({
      data: { assetId: asset.id, requesterId: holder.id, description: "Screen flickers", status: "RESOLVED", resolutionNotes: "Cable replaced" },
    });
    return { manager, holder, stranger, asset };
  }

  it("lists allocations and maintenance requests, newest first", async () => {
    const { manager, asset } = await setup();
    signInAs(manager);

    const res = await get(asset.id);
    expect(res.status).toBe(200);
    expect(res.body.allocations).toHaveLength(2);
    expect(res.body.allocations[0].status).toBe("ACTIVE");
    expect(res.body.allocations[1]).toMatchObject({ status: "RETURNED", returnCondition: "FAIR", returnNotes: "scratched" });
    expect(res.body.allocations[0].holder.firstName).toBeDefined();
    expect(res.body.maintenance).toHaveLength(1);
    expect(res.body.maintenance[0]).toMatchObject({ description: "Screen flickers", status: "RESOLVED", resolutionNotes: "Cable replaced" });
  });

  it("answers 404 for an asset the caller may not see", async () => {
    const { stranger, asset } = await setup();
    signInAs(stranger);
    expect((await get(asset.id)).status).toBe(404);
  });
});
