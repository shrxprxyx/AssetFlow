import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/services/prisma";
import { requireAuth } from "@/services/guards";
import { assetsVisibleTo } from "@/services/assetAccess";

const LIMIT = 100;
const person = { select: { id: true, firstName: true, lastName: true } };

// GET /api/assets/:id/records
// The per-asset history the problem statement asks for: every allocation and
// every maintenance request, newest first. Status changes are in /history.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAuth();
  if (!guard.ok) return guard.response;

  const { id } = await params;
  const assetId = Number(id);
  if (!Number.isInteger(assetId) || assetId <= 0) {
    return NextResponse.json({ error: "invalid_id", message: "Invalid asset id" }, { status: 400 });
  }

  // An asset the person may not see is "not found", as for /history.
  const visible = await prisma.asset.count({ where: { AND: [{ id: assetId }, assetsVisibleTo(guard.user)] } });
  if (!visible) {
    return NextResponse.json({ error: "not_found", message: "Asset not found" }, { status: 404 });
  }

  const [allocations, maintenance] = await Promise.all([
    prisma.allocation.findMany({
      where: { assetId },
      orderBy: [{ allocatedDate: "desc" }, { id: "desc" }],
      take: LIMIT,
      select: {
        id: true,
        status: true,
        holderType: true,
        allocatedDate: true,
        expectedReturnDate: true,
        returnedDate: true,
        returnCondition: true,
        returnNotes: true,
        holder: person,
        holderDept: { select: { id: true, name: true } },
      },
    }),
    prisma.maintenanceRequest.findMany({
      where: { assetId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: LIMIT,
      select: {
        id: true,
        description: true,
        priority: true,
        status: true,
        createdAt: true,
        resolvedAt: true,
        resolutionNotes: true,
        requester: person,
        technician: person,
      },
    }),
  ]);

  return NextResponse.json({ allocations, maintenance });
}
