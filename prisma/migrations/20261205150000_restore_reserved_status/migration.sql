-- RESERVED is a required lifecycle state in the problem statement ("Available, Allocated,
-- Reserved, Under Maintenance, Lost, Retired, Disposed"). Put it back after the earlier
-- migration removed it. ADD VALUE needs no table rewrite and leaves the indexes alone.
ALTER TYPE "AssetStatus" ADD VALUE IF NOT EXISTS 'RESERVED' BEFORE 'UNDER_MAINTENANCE';
