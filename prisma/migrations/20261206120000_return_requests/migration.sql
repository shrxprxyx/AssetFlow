-- A holder asks to return an asset; an Asset Manager approves or declines.
ALTER TABLE "Allocation"
  ADD COLUMN "returnRequestedAt" TIMESTAMP(3),
  ADD COLUMN "requestedCondition" "AssetCondition",
  ADD COLUMN "requestedNotes" TEXT;
