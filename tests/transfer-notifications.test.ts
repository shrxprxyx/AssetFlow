import { describe, it, expect, beforeEach } from "vitest";
import { createTransferRequest, approveTransfer, rejectTransfer, cancelTransfer, listTransfers } from "@/services/transfers";
import type { Actor } from "@/services/transfers";
import { logActivity } from "./helpers/logActivity";
import { prisma } from "@/services/prisma";
import { resetDb, createUser, createAsset, createDepartment } from "./helpers/db";

type U = Awaited<ReturnType<typeof createUser>>;
const actor = (u: U): Actor => ({ userId: u.id, role: u.role, departmentId: u.departmentId });

const notified = async (type: string) =>
  (await prisma.notification.findMany({ where: { type }, orderBy: { userId: "asc" } })).map((n) => n.userId);

describe("transfer notifications", () => {
  let admin: U, manager: U, headA: U, headB: U, holder: U, requester: U, bystander: U;
  let assetId: number;

  beforeEach(async () => {
    await resetDb();
    const [deptA, deptB] = await Promise.all([createDepartment("A"), createDepartment("B")]);
    admin = await createUser({ role: "ADMIN" });
    manager = await createUser({ role: "ASSET_MANAGER" });
    headA = await createUser({ role: "DEPARTMENT_HEAD", departmentId: deptA.id });
    headB = await createUser({ role: "DEPARTMENT_HEAD", departmentId: deptB.id });
    holder = await createUser({ departmentId: deptA.id });
    requester = await createUser({ departmentId: deptB.id });
    bystander = await createUser({ departmentId: deptB.id });

    const asset = await createAsset({ status: "ALLOCATED" });
    assetId = asset.id;
    await prisma.allocation.create({
      data: { assetId, holderId: holder.id, holderType: "EMPLOYEE", status: "ACTIVE" },
    });
  });

  /** An employee asks for the asset for themselves; returns the request id. */
  async function employeeRequests() {
    const { request } = await createTransferRequest(actor(requester), { assetId, toHolderId: requester.id });
    await logActivity("transfer_requested", {
      actorId: requester.id,
      resourceType: "TransferRequest",
      resourceId: request.id,
    });
    return request.id;
  }

  it("tells the approvers, the holder's department head and the holder when a request is made", async () => {
    await employeeRequests();

    const ids = await notified("transfer_requested");
    expect(ids.sort()).toEqual([admin.id, manager.id, headA.id, holder.id].sort());
    // Not the requester, not an unrelated employee, not another department's head.
    expect(ids).not.toContain(requester.id);
    expect(ids).not.toContain(bystander.id);
    expect(ids).not.toContain(headB.id);
  });

  it("sends each person only one notification per event", async () => {
    await employeeRequests();
    const ids = await notified("transfer_requested");
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("on approval tells the requester (once) and the previous holder, not the approver", async () => {
    const requestId = await employeeRequests();
    await approveTransfer(actor(manager), requestId);
    await logActivity("transfer_approved", {
      actorId: manager.id,
      resourceType: "TransferRequest",
      resourceId: requestId,
    });

    const ids = await notified("transfer_approved");
    // The requester is also the new holder, so they appear once.
    expect(ids.sort()).toEqual([requester.id, holder.id].sort());
    expect(ids).not.toContain(manager.id);
  });

  it("when a manager hands the asset to someone else, the new and previous holders are told", async () => {
    const { request, autoApproved } = await createTransferRequest(actor(manager), {
      assetId,
      toHolderId: bystander.id,
    });
    expect(autoApproved).toBe(true);
    await logActivity("transfer_completed", {
      actorId: manager.id,
      resourceType: "TransferRequest",
      resourceId: request.id,
    });

    const ids = await notified("transfer_completed");
    expect(ids.sort()).toEqual([bystander.id, holder.id].sort());
    expect(ids).not.toContain(manager.id);
  });

  it("a manager's own request does not create an approval notification", async () => {
    const { request } = await createTransferRequest(actor(manager), { assetId, toHolderId: bystander.id });
    await logActivity("transfer_requested", {
      actorId: manager.id,
      resourceType: "TransferRequest",
      resourceId: request.id,
    });
    expect(await notified("transfer_requested")).toEqual([]);
  });

  it("tells only the requester when a request is rejected", async () => {
    const requestId = await employeeRequests();
    await rejectTransfer(actor(manager), requestId);
    await logActivity("transfer_rejected", {
      actorId: manager.id,
      resourceType: "TransferRequest",
      resourceId: requestId,
    });

    expect(await notified("transfer_rejected")).toEqual([requester.id]);
  });

  it("does not notify requesters about cancelling their own request", async () => {
    const requestId = await employeeRequests();
    await cancelTransfer(actor(requester), requestId);
    await logActivity("transfer_cancelled", {
      actorId: requester.id,
      resourceType: "TransferRequest",
      resourceId: requestId,
    });

    expect(await notified("transfer_cancelled")).toEqual([]);
  });
});
describe("stale transfer approval", () => {
  it("cancels the request, logs it, tells the requester, and doesn't record the approver", async () => {
    await resetDb();
    const admin = await createUser({ role: "ADMIN" });
    const holder = await createUser({});
    const requester = await createUser({});
    const newHolder = await createUser({});
    const asset = await createAsset({ status: "ALLOCATED" });
    const alloc = await prisma.allocation.create({
      data: { assetId: asset.id, holderId: holder.id, holderType: "EMPLOYEE", status: "ACTIVE" },
    });
    const { request } = await createTransferRequest(actor(requester), {
      assetId: asset.id,
      toHolderId: requester.id,
    });
    // The holder changes behind the request's back.
    await prisma.allocation.update({ where: { id: alloc.id }, data: { holderId: newHolder.id } });

    await expect(approveTransfer(actor(admin), request.id)).rejects.toMatchObject({ status: 409 });

    const row = await prisma.transferRequest.findUniqueOrThrow({ where: { id: request.id } });
    expect(row.status).toBe("CANCELLED");
    expect(row.approvedBy).toBeNull();
    expect(row.approvedAt).toBeNull();
    const events = await prisma.activityLog.findMany({ where: { action: "transfer_cancelled" } });
    expect(events).toHaveLength(1);
    expect(events[0].resourceId).toBe(request.id);
    const notes = await prisma.notification.findMany({ where: { type: "transfer_cancelled" } });
    expect(notes.map((n) => n.userId)).toEqual([requester.id]);
  });
});

describe("transfer keeps the return date", () => {
  it("gives the new allocation the previous expected return date", async () => {
    await resetDb();
    const manager = await createUser({ role: "ASSET_MANAGER" });
    const holder = await createUser({});
    const next = await createUser({});
    const asset = await createAsset({ status: "ALLOCATED" });
    const due = new Date("2030-01-15T00:00:00.000Z");
    await prisma.allocation.create({
      data: { assetId: asset.id, holderId: holder.id, holderType: "EMPLOYEE", status: "ACTIVE", expectedReturnDate: due },
    });

    await createTransferRequest(actor(manager), { assetId: asset.id, toHolderId: next.id });

    const current = await prisma.allocation.findFirstOrThrow({ where: { assetId: asset.id, status: "ACTIVE" } });
    expect(current.holderId).toBe(next.id);
    expect(current.expectedReturnDate?.toISOString()).toBe(due.toISOString());
  });
});

describe("department head's transfer list", () => {
  it("includes requests for assets the department holds, and lets the head decide them", async () => {
    await resetDb();
    const dept = await createDepartment("Held");
    const head = await createUser({ role: "DEPARTMENT_HEAD", departmentId: dept.id });
    const requester = await createUser({});
    const asset = await createAsset({ status: "ALLOCATED" });
    await prisma.allocation.create({
      data: { assetId: asset.id, holderDeptId: dept.id, holderType: "DEPARTMENT", status: "ACTIVE" },
    });
    const { request } = await createTransferRequest(actor(requester), {
      assetId: asset.id,
      toHolderId: requester.id,
    });

    const { data } = await listTransfers(actor(head), "PENDING");

    const row = data.find((r) => r.id === request.id);
    expect(row?.canDecide).toBe(true);
  });
});
