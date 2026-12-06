import { describe, it, expect, beforeEach } from "vitest";
import { getUtilizationByDepartment, getMostUsedAssets } from "@/services/reports";
import { prisma } from "@/services/prisma";
import { resetDb, createUser, createAsset, createDepartment } from "./helpers/db";

// These two reports used to read every allocation and every asset into memory.
// They now aggregate in the database; the numbers must stay the same.

describe("report aggregates", () => {
  beforeEach(resetDb);

  const allocate = (assetId: number, holderId: number, status: "ACTIVE" | "RETURNED", daysAgo: number) =>
    prisma.allocation.create({
      data: { assetId, holderId, holderType: "EMPLOYEE", status, allocatedDate: new Date(Date.now() - daysAgo * 86_400_000) },
    });

  it("utilization: the latest allocation decides an asset's department", async () => {
    const [eng, ops] = await Promise.all([createDepartment("Engineering"), createDepartment("Operations")]);
    const [inEng, inOps] = await Promise.all([createUser({ departmentId: eng.id }), createUser({ departmentId: ops.id })]);
    const [a, b, c] = await Promise.all([createAsset(), createAsset(), createAsset()]);

    await allocate(a.id, inEng.id, "ACTIVE", 1); // Engineering, out
    await allocate(b.id, inEng.id, "RETURNED", 1); // Engineering, back
    await allocate(c.id, inOps.id, "RETURNED", 10); // was Operations ...
    await allocate(c.id, inEng.id, "ACTIVE", 2); // ... now Engineering

    const rows = await getUtilizationByDepartment();
    expect(rows).toEqual([{ department: "Engineering", total: 3, allocated: 2, utilizationPct: 67 }]);
  });

  it("most used: bookings plus allocations, highest first, unused assets left out", async () => {
    const user = await createUser();
    const [busy, some, unused] = await Promise.all([createAsset(), createAsset(), createAsset()]);
    await allocate(busy.id, user.id, "RETURNED", 5);
    await allocate(busy.id, user.id, "ACTIVE", 1);
    await allocate(some.id, user.id, "RETURNED", 3);
    await prisma.resourceBooking.create({
      data: { resourceId: busy.id, bookerId: user.id, startTime: new Date(Date.now() + 3_600_000), endTime: new Date(Date.now() + 7_200_000), status: "UPCOMING" },
    });

    const rows = await getMostUsedAssets(10);
    expect(rows.map((r) => [r.assetId, r.bookingCount, r.allocationCount, r.totalUsage])).toEqual([
      [busy.id, 1, 2, 3],
      [some.id, 0, 1, 1],
    ]);
    expect(rows.find((r) => r.assetId === unused.id)).toBeUndefined();
    expect(await getMostUsedAssets(1)).toHaveLength(1);
  });
});
