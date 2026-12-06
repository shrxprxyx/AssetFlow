import { prisma } from "./prisma";
import { buildHeatmap } from "@/utils/heatmap";

const MONTHS_BACK = 6;

function monthKey(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
function monthLabel(d: Date) {
  return d.toLocaleDateString("en-US", { month: "short", year: "2-digit" });
}

// ── Utilization by department ───────────────────────────────────────
// "Utilization" here = how many of a department's currently-held assets
// are actively allocated out, vs. sitting available. We treat an asset as
// "belonging" to a department if it has ever been allocated to someone
// in that department (its most recent allocation determines the dept).
export async function getUtilizationByDepartment() {
  // Grouped in the database: one row per department, however many allocations
  // there have ever been. DISTINCT ON keeps each asset's latest allocation.
  const rows = await prisma.$queryRaw<{ department: string; total: number; allocated: number }[]>`
    SELECT d."name" AS department,
           COUNT(*)::int AS total,
           (COUNT(*) FILTER (WHERE l."status" = 'ACTIVE'))::int AS allocated
    FROM (
      SELECT DISTINCT ON ("assetId") "assetId", "holderId", "status"
      FROM "Allocation"
      ORDER BY "assetId", "allocatedDate" DESC, "id" DESC
    ) l
    JOIN "User" u ON u."id" = l."holderId"
    JOIN "Department" d ON d."id" = u."departmentId" AND d."status" = 'ACTIVE'
    GROUP BY d."id", d."name"
    ORDER BY d."name" ASC
  `;

  return rows.map((r) => ({
    department: r.department,
    total: r.total,
    allocated: r.allocated,
    utilizationPct: r.total > 0 ? Math.round((r.allocated / r.total) * 100) : 0,
  }));
}

// ── Maintenance frequency over time ─────────────────────────────────
export async function getMaintenanceFrequency() {
  const since = new Date();
  since.setMonth(since.getMonth() - (MONTHS_BACK - 1));
  since.setDate(1);
  since.setHours(0, 0, 0, 0);

  const requests = await prisma.maintenanceRequest.findMany({
    where: { createdAt: { gte: since } },
    select: { createdAt: true },
  });

  const buckets = new Map<string, { label: string; count: number }>();
  for (let i = 0; i < MONTHS_BACK; i++) {
    const d = new Date(since);
    d.setMonth(d.getMonth() + i);
    buckets.set(monthKey(d), { label: monthLabel(d), count: 0 });
  }
  for (const r of requests) {
    const key = monthKey(r.createdAt);
    const bucket = buckets.get(key);
    if (bucket) bucket.count += 1;
  }

  return [...buckets.values()];
}

// ── Most-used assets (bookings + allocations) ───────────────────────
export async function getMostUsedAssets(limit = 10) {
  // Counted and ranked in the database; only the top `limit` rows come back.
  const rows = await prisma.$queryRaw<
    { id: number; assetTag: string; name: string; bookingCount: number; allocationCount: number }[]
  >`
    SELECT a."id", a."assetTag", a."name",
           COALESCE(b.n, 0)::int AS "bookingCount",
           COALESCE(al.n, 0)::int AS "allocationCount"
    FROM "Asset" a
    LEFT JOIN (SELECT "resourceId", COUNT(*) AS n FROM "ResourceBooking" GROUP BY "resourceId") b
      ON b."resourceId" = a."id"
    LEFT JOIN (SELECT "assetId", COUNT(*) AS n FROM "Allocation" GROUP BY "assetId") al
      ON al."assetId" = a."id"
    WHERE COALESCE(b.n, 0) + COALESCE(al.n, 0) > 0
    ORDER BY COALESCE(b.n, 0) + COALESCE(al.n, 0) DESC, a."id" ASC
    LIMIT ${limit}
  `;

  return rows.map((r) => ({
    assetId: r.id,
    assetTag: r.assetTag,
    name: r.name,
    bookingCount: r.bookingCount,
    allocationCount: r.allocationCount,
    totalUsage: r.bookingCount + r.allocationCount,
  }));
}

// ── Idle assets (available, never allocated) ────────────────────────
export async function getIdleAssets(limit = 10) {
  const assets = await prisma.asset.findMany({
    where: { status: "AVAILABLE", allocations: { none: {} } },
    select: { id: true, assetTag: true, name: true, location: true, createdAt: true },
    orderBy: { createdAt: "asc" },
    take: limit,
  });

  return assets.map((a) => ({
    assetId: a.id,
    assetTag: a.assetTag,
    name: a.name,
    location: a.location,
    daysIdle: Math.floor((Date.now() - a.createdAt.getTime()) / (1000 * 60 * 60 * 24)),
  }));
}

// ── Assets needing attention (poor condition or long in service) ────
const RETIREMENT_THRESHOLD_YEARS = 3;

export async function getDueForMaintenance(limit = 10) {
  const cutoff = new Date();
  cutoff.setFullYear(cutoff.getFullYear() - RETIREMENT_THRESHOLD_YEARS);

  const assets = await prisma.asset.findMany({
    where: {
      status: { not: "UNDER_MAINTENANCE" },
      OR: [{ condition: "POOR" }, { acquisitionDate: { lt: cutoff } }],
    },
    select: {
      id: true,
      assetTag: true,
      name: true,
      condition: true,
      acquisitionDate: true,
      status: true,
    },
    take: limit,
  });

  return assets.map((a) => ({
    assetId: a.id,
    assetTag: a.assetTag,
    name: a.name,
    condition: a.condition,
    status: a.status,
    reason:
      a.condition === "POOR" && a.acquisitionDate && a.acquisitionDate < cutoff
        ? "Poor condition & nearing retirement"
        : a.condition === "POOR"
        ? "Poor condition"
        : `${RETIREMENT_THRESHOLD_YEARS}+ years in service`,
  }));
}

export async function getReportsSummary() {
  const [utilizationByDepartment, maintenanceFrequency, mostUsedAssets, idleAssets, dueForMaintenance] =
    await Promise.all([
      getUtilizationByDepartment(),
      getMaintenanceFrequency(),
      getMostUsedAssets(),
      getIdleAssets(),
      getDueForMaintenance(),
    ]);

  const totalAssets = await prisma.asset.count();
  const avgUtilization =
    utilizationByDepartment.length > 0
      ? Math.round(
          utilizationByDepartment.reduce((sum, d) => sum + d.utilizationPct, 0) / utilizationByDepartment.length
        )
      : 0;
  const maintenanceThisMonth = maintenanceFrequency[maintenanceFrequency.length - 1]?.count ?? 0;

  return {
    utilizationByDepartment,
    maintenanceFrequency,
    mostUsedAssets,
    idleAssets,
    dueForMaintenance,
    summary: {
      totalAssets,
      avgUtilization,
      maintenanceThisMonth,
      idleCount: idleAssets.length,
      attentionCount: dueForMaintenance.length,
    },
  };
}

// ── Booking heatmap (weekday x hour) ────────────────────────────────
export async function getBookingHeatmap(opts: { days: number; timeZone: string; now?: Date }) {
  const now = opts.now ?? new Date();
  // buildHeatmap with no bookings gives us the exact window to query.
  const shape = buildHeatmap([], { now, days: opts.days, timeZone: opts.timeZone, resourceCount: 0 });

  const [resourceCount, bookings] = await Promise.all([
    prisma.asset.count({ where: { isBookable: true } }),
    prisma.resourceBooking.findMany({
      where: {
        status: { not: "CANCELLED" },
        startTime: { lt: shape.to },
        endTime: { gt: shape.from },
      },
      select: { startTime: true, endTime: true },
    }),
  ]);

  return buildHeatmap(bookings, { now, days: opts.days, timeZone: opts.timeZone, resourceCount });
}
