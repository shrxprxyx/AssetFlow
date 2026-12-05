import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/services/prisma";
import { recordActivity, dispatchActivity } from "@/services/outbox";
import { requireWriteAuth } from "@/services/guards";

// Body: { status: "ACTIVE" | "INACTIVE" }. Admin only.
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const guard = await requireWriteAuth("ADMIN");
  if (!guard.ok) return guard.response;

  const employeeId = Number(id);
  if (!Number.isInteger(employeeId) || employeeId <= 0) {
    return NextResponse.json({ error: "invalid_id", message: "Invalid employee id" }, { status: 400 });
  }

  const body = await req.json().catch(() => ({}));
  if (body?.status !== "ACTIVE" && body?.status !== "INACTIVE") {
    return NextResponse.json(
      { error: "validation_error", message: "status must be ACTIVE or INACTIVE", field: "status" },
      { status: 400 }
    );
  }

  if (employeeId === guard.user.userId && body.status === "INACTIVE") {
    return NextResponse.json(
      { error: "self_change", message: "You can't deactivate your own account" },
      { status: 400 }
    );
  }

  const target = await prisma.user.findUnique({ where: { id: employeeId } });
  if (!target) {
    return NextResponse.json({ error: "not_found", message: "Employee not found" }, { status: 404 });
  }

  // The event commits with the change (see services/outbox.ts).
  let eventId = 0;
  const updated = await prisma.$transaction(async (tx) => {
    if (body.status === "INACTIVE") {
      // Work only they can finish must be handed over first. Headship is the
      // exception: a department can sit without a head, so it is cleared here.
      const [assets, tasks] = await Promise.all([
        tx.allocation.count({ where: { holderId: employeeId, status: "ACTIVE" } }),
        tx.maintenanceRequest.count({
          where: { technicianId: employeeId, status: { in: ["APPROVED", "IN_PROGRESS"] } },
        }),
      ]);
      if (assets > 0 || tasks > 0) return { blocked: { assets, tasks } };
      await tx.department.updateMany({ where: { headId: employeeId }, data: { headId: null } });
    }
    const saved = await tx.user.update({
      where: { id: employeeId },
      // A deactivated account that is later reactivated must not revive its old sessions.
      data: { status: body.status, sessionVersion: { increment: 1 } },
    });
    eventId = await recordActivity(tx, "employee_status_changed", {
      actorId: guard.user.userId,
      resourceType: "User",
      resourceId: employeeId,
      changes: { from: target.status, to: saved.status },
    });
    return saved;
  });
  if ("blocked" in updated) {
    const { assets, tasks } = updated.blocked;
    const parts = [
      assets > 0 && `${assets} asset${assets === 1 ? "" : "s"} still allocated to them`,
      tasks > 0 && `${tasks} open maintenance task${tasks === 1 ? "" : "s"}`,
    ].filter(Boolean);
    return NextResponse.json(
      {
        error: "user_has_work",
        message: `Can't deactivate this user yet: ${parts.join(" and ")}. Return or reassign them first.`,
        assets,
        tasks,
      },
      { status: 409 }
    );
  }
  await dispatchActivity(eventId);

  return NextResponse.json({ id: updated.id, status: updated.status });
}
