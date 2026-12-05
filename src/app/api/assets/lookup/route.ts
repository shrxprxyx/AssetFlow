import { NextRequest, NextResponse } from "next/server";
import { AssetStatus, type Prisma } from "@prisma/client";
import { prisma } from "@/services/prisma";
import { requireAuth } from "@/services/guards";

const MIN_QUERY_LENGTH = 2;
const MAX_RESULTS = 20;

// GET /api/assets/lookup?q=chair&status=ALLOCATED
//
// Finds an asset by tag or name so a form can act on it (ask for it, report it
// broken) without the person being allowed to browse it. It says only what the
// form needs: the tag, name and status, and whether the caller holds it. Not who
// holds it, where it is, its serial number or what it cost. Those stay in the
// registry (GET /api/assets), which follows the role's visibility rules.
export async function GET(req: NextRequest) {
  const guard = await requireAuth();
  if (!guard.ok) return guard.response;

  const { searchParams } = new URL(req.url);

  const status = searchParams.get("status");
  if (status && !(Object.values(AssetStatus) as string[]).includes(status)) {
    return NextResponse.json(
      { error: "validation_error", message: `status must be one of ${Object.values(AssetStatus).join(", ")}`, field: "status" },
      { status: 400 }
    );
  }

  // The search box asks before anything is typed, so a short query is an empty
  // answer, not an error. It also stops the list being read out wholesale.
  const q = searchParams.get("q")?.trim() ?? "";
  if (q.length < MIN_QUERY_LENGTH) return NextResponse.json({ data: [], total: 0 });

  const where: Prisma.AssetWhereInput = {
    OR: [
      { assetTag: { contains: q, mode: "insensitive" } },
      { name: { contains: q, mode: "insensitive" } },
    ],
    ...(status && { status: status as AssetStatus }),
  };

  const [rows, total] = await Promise.all([
    prisma.asset.findMany({
      where,
      select: {
        id: true,
        assetTag: true,
        name: true,
        status: true,
        allocations: { where: { status: "ACTIVE", holderId: guard.user.userId }, select: { id: true }, take: 1 },
      },
      orderBy: { assetTag: "asc" },
      take: MAX_RESULTS,
    }),
    prisma.asset.count({ where }),
  ]);

  return NextResponse.json({
    data: rows.map(({ allocations, ...asset }) => ({ ...asset, heldByMe: allocations.length > 0 })),
    total,
  });
}
