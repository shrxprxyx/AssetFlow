import { NextResponse } from "next/server";
import { prisma } from "@/services/prisma";
import { requireAuth } from "@/services/guards";

export async function GET() {
  // Aggregate counts only — safe for every signed-in role.
  const guard = await requireAuth();
  if (!guard.ok) return guard.response;

  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const inAWeek = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

  const [available, allocated, maintenanceToday, activeBookings, pendingTransfers, overdue, upcoming] =
    await Promise.all([
      prisma.asset.count({ where: { status: "AVAILABLE" } }),
      prisma.asset.count({ where: { status: "ALLOCATED" } }),
      // Maintenance on today's plate: work approved or under way, plus anything raised or finished today.
      prisma.maintenanceRequest.count({
        where: {
          OR: [
            { status: { in: ["APPROVED", "IN_PROGRESS"] } },
            { createdAt: { gte: startOfToday } },
            { resolvedAt: { gte: startOfToday } },
          ],
        },
      }),
      prisma.resourceBooking.count({ where: { status: { in: ["UPCOMING", "ONGOING"] } } }),
      prisma.transferRequest.count({ where: { status: "PENDING" } }),
      prisma.allocation.count({
        where: { status: "ACTIVE", expectedReturnDate: { lt: now } },
      }),
      prisma.allocation.count({
        where: { status: "ACTIVE", expectedReturnDate: { gte: now, lte: inAWeek } },
      }),
    ]);

  return NextResponse.json({
    available,
    allocated,
    maintenanceToday,
    activeBookings,
    pendingTransfers,
    overdue,
    upcomingReturns: upcoming,
  });
}
