import type { Prisma } from "@prisma/client";
import type { AuthUser } from "./guards";

/**
 * Which assets a person may see (README, "User roles"):
 *
 *   Admin, Asset Manager : all of them
 *   Department Head      : their department's (owned by it, or held by it or its
 *                          people), the ones they hold, and free stock, which
 *                          they can hand out to their department
 *   Employee             : the ones they hold
 *
 * Combine with a request's own filters as { AND: [assetsVisibleTo(user), filters] },
 * so a search narrows what the person may see and never widens it.
 */
export function assetsVisibleTo(user: Pick<AuthUser, "userId" | "role" | "departmentId">): Prisma.AssetWhereInput {
  if (user.role === "ADMIN" || user.role === "ASSET_MANAGER") return {};

  const heldByMe: Prisma.AssetWhereInput = {
    allocations: { some: { status: "ACTIVE", holderId: user.userId } },
  };
  if (user.role !== "DEPARTMENT_HEAD") return heldByMe;

  const freeStock: Prisma.AssetWhereInput = { status: "AVAILABLE" };
  const dept = user.departmentId;
  if (dept === null) return { OR: [heldByMe, freeStock] };

  return {
    OR: [
      heldByMe,
      freeStock,
      { departmentId: dept },
      {
        allocations: {
          some: { status: "ACTIVE", OR: [{ holderDeptId: dept }, { holder: { departmentId: dept } }] },
        },
      },
    ],
  };
}
