-- Nothing ever set AssetStatus.RESERVED or AllocationStatus.OVERDUE (overdue is
-- worked out from expectedReturnDate), and AuditFinding.conditionAfter was never
-- written. Postgres can't drop one enum value, so each enum is rebuilt.

-- Safety net: map any stray rows onto a value that still exists.
UPDATE "Asset" SET "status" = 'AVAILABLE' WHERE "status" = 'RESERVED';
UPDATE "AssetHistory" SET "fromStatus" = 'AVAILABLE' WHERE "fromStatus" = 'RESERVED';
UPDATE "AssetHistory" SET "toStatus" = 'AVAILABLE' WHERE "toStatus" = 'RESERVED';
UPDATE "Allocation" SET "status" = 'ACTIVE' WHERE "status" = 'OVERDUE';

ALTER TABLE "AuditFinding" DROP COLUMN "conditionAfter";

-- AssetStatus
ALTER TYPE "AssetStatus" RENAME TO "AssetStatus_old";
CREATE TYPE "AssetStatus" AS ENUM ('AVAILABLE', 'ALLOCATED', 'UNDER_MAINTENANCE', 'LOST', 'RETIRED', 'DISPOSED');
ALTER TABLE "Asset" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "Asset" ALTER COLUMN "status" TYPE "AssetStatus" USING ("status"::text::"AssetStatus");
ALTER TABLE "Asset" ALTER COLUMN "status" SET DEFAULT 'AVAILABLE';
ALTER TABLE "AssetHistory" ALTER COLUMN "fromStatus" TYPE "AssetStatus" USING ("fromStatus"::text::"AssetStatus");
ALTER TABLE "AssetHistory" ALTER COLUMN "toStatus" TYPE "AssetStatus" USING ("toStatus"::text::"AssetStatus");
DROP TYPE "AssetStatus_old";

-- AllocationStatus. The partial unique index compares against the old type, so
-- it is dropped for the rebuild and created again unchanged.
DROP INDEX "allocation_one_active_per_asset";
ALTER TYPE "AllocationStatus" RENAME TO "AllocationStatus_old";
CREATE TYPE "AllocationStatus" AS ENUM ('ACTIVE', 'RETURNED');
ALTER TABLE "Allocation" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "Allocation" ALTER COLUMN "status" TYPE "AllocationStatus" USING ("status"::text::"AllocationStatus");
ALTER TABLE "Allocation" ALTER COLUMN "status" SET DEFAULT 'ACTIVE';
DROP TYPE "AllocationStatus_old";
CREATE UNIQUE INDEX "allocation_one_active_per_asset"
  ON "Allocation" ("assetId")
  WHERE "status" = 'ACTIVE';
