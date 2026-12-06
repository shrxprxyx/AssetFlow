import { describe, it, expect, beforeEach } from "vitest";
import { GET as dashboard } from "@/app/api/dashboard/route";
import { prisma } from "@/services/prisma";
import { resetDb, createUser, createAsset } from "./helpers/db";
import { signInAs } from "./helpers/auth";
import { call } from "./helpers/http";

const DAY = 24 * 3_600_000;

describe("dashboard KPIs", () => {
  beforeEach(async () => {
    await resetDb();
    signInAs(await createUser());
  });

  it("Maintenance Today counts open work and today's requests, not every asset under maintenance", async () => {
    const requester = await createUser();
    const old = new Date(Date.now() - 10 * DAY);
    const mk = async (status: "PENDING" | "APPROVED" | "IN_PROGRESS" | "RESOLVED" | "REJECTED", createdAt?: Date, resolvedAt?: Date) => {
      const asset = await createAsset();
      await prisma.maintenanceRequest.create({
        data: { assetId: asset.id, requesterId: requester.id, description: "x", status, createdAt, resolvedAt },
      });
    };
    await mk("APPROVED", old); // counts: approved work
    await mk("IN_PROGRESS", old); // counts: under way
    await mk("PENDING"); // counts: raised today
    await mk("PENDING", old); // not: old and still waiting
    await mk("RESOLVED", old, old); // not: finished long ago
    await mk("RESOLVED", old, new Date()); // counts: resolved today
    await createAsset({ status: "UNDER_MAINTENANCE" }); // an asset with no request does not count

    const res = await call(dashboard, "GET", "/api/dashboard");
    expect(res.body.maintenanceToday).toBe(4);
  });

  it("Upcoming Returns only counts returns due within 7 days", async () => {
    const holder = await createUser();
    const mk = async (expectedReturnDate: Date) => {
      const asset = await createAsset({ status: "ALLOCATED" });
      await prisma.allocation.create({
        data: { assetId: asset.id, holderId: holder.id, holderType: "EMPLOYEE", status: "ACTIVE", expectedReturnDate },
      });
    };
    await mk(new Date(Date.now() + 2 * DAY)); // due soon
    await mk(new Date(Date.now() + 30 * DAY)); // far off
    await mk(new Date(Date.now() - DAY)); // overdue

    const { body } = await call(dashboard, "GET", "/api/dashboard");
    expect(body.upcomingReturns).toBe(1);
    expect(body.overdue).toBe(1);
  });
});
