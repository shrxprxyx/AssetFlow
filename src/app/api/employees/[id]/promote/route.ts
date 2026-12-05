import { NextRequest, NextResponse } from "next/server";
import { promoteSchema } from "@/utils/schemas";
import { prisma } from "@/services/prisma";
import { recordActivity, dispatchActivity } from "@/services/outbox";
import { requireWriteAuth } from "@/services/guards";
import { readJson, validationError } from "@/utils/http";

// Changes an employee's role (promote or demote). Admin only.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  // Role is read from the database, not the login token, so a demoted admin
  // loses this power immediately instead of when their token expires.
  const guard = await requireWriteAuth("ADMIN");
  if (!guard.ok) return guard.response;

  const employeeId = Number(id);
  if (!Number.isInteger(employeeId) || employeeId <= 0) {
    return NextResponse.json({ error: "invalid_id", message: "Invalid employee id" }, { status: 400 });
  }

  const json = await readJson(req);
  if (!json.ok) return json.response;
  const parsed = promoteSchema.safeParse(json.body);
  if (!parsed.success) return validationError(parsed.error);

  if (employeeId === guard.user.userId) {
    return NextResponse.json({ error: "self_change", message: "You can't change your own role" }, { status: 400 });
  }

  const target = await prisma.user.findUnique({ where: { id: employeeId } });
  if (!target) {
    return NextResponse.json({ error: "not_found", message: "Employee not found" }, { status: 404 });
  }

  // The event commits with the change (see services/outbox.ts).
  let eventId = 0;
  const updated = await prisma.$transaction(async (tx) => {
    // Two Admins demoting each other at the same moment must not leave none:
    // lock every Admin in a fixed order, then check this Admin still is one.
    await tx.$queryRaw`SELECT id FROM "User" WHERE role = 'ADMIN' ORDER BY id FOR UPDATE`;
    const actor = await tx.user.findUnique({
      where: { id: guard.user.userId },
      select: { role: true, status: true },
    });
    if (actor?.role !== "ADMIN" || actor.status !== "ACTIVE") {
      return null;
    }
    const saved = await tx.user.update({
      where: { id: employeeId },
      data: { role: parsed.data.role },
    });
    eventId = await recordActivity(tx, "role_changed", {
      actorId: guard.user.userId,
      resourceType: "User",
      resourceId: employeeId,
      changes: { from: target.role, to: saved.role },
    });
    return saved;
  });
  if (!updated) {
    return NextResponse.json({ error: "forbidden", message: "You are no longer an Admin" }, { status: 403 });
  }
  await dispatchActivity(eventId);

  return NextResponse.json({ id: updated.id, role: updated.role });
}
