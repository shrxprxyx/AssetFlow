-- Category-specific fields (problem statement, Screen 3 Tab B).
-- A category lists its extra fields; each asset keeps its values for them.
ALTER TABLE "AssetCategory" ADD COLUMN "customFields" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "Asset" ADD COLUMN "customValues" JSONB NOT NULL DEFAULT '{}';
