-- A Department Head can book a shared resource on behalf of their department.
-- The booker is still recorded; this only says which department it is for.
ALTER TABLE "ResourceBooking" ADD COLUMN "onBehalfOfDeptId" INTEGER;

ALTER TABLE "ResourceBooking"
  ADD CONSTRAINT "ResourceBooking_onBehalfOfDeptId_fkey"
  FOREIGN KEY ("onBehalfOfDeptId") REFERENCES "Department"("id") ON DELETE SET NULL ON UPDATE CASCADE;
