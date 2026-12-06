import { describe, it, expect, beforeEach } from "vitest";
import { POST as book, GET as list } from "@/app/api/bookings/route";
import { prisma } from "@/services/prisma";
import { resetDb, createUser, createAsset, createDepartment } from "./helpers/db";
import { signInAs } from "./helpers/auth";
import { call } from "./helpers/http";

const at = (hour: number) => new Date(Date.UTC(2030, 0, 15, hour)).toISOString();
const reserve = (resourceId: number, hour: number, extra: object = {}) =>
  call(book, "POST", "/api/bookings", { resourceId, startTime: at(hour), endTime: at(hour + 1), ...extra });

describe("booking on behalf of a department", () => {
  beforeEach(resetDb);

  it("a Department Head books for their own department and the booker is still recorded", async () => {
    const dept = await createDepartment();
    const head = await createUser({ role: "DEPARTMENT_HEAD", departmentId: dept.id });
    const room = await createAsset({ isBookable: true });
    signInAs(head);

    const res = await reserve(room.id, 9, { onBehalfOfDepartment: true });
    expect(res.status).toBe(201);
    expect(res.body.booking.bookerId).toBe(head.id);
    expect(res.body.booking.onBehalfOfDeptId).toBe(dept.id);

    const day = await call(list, "GET", `/api/bookings?resourceId=${room.id}&date=2030-01-15`);
    expect(day.body.bookings[0].onBehalfOfDept.name).toBe(dept.name);
  });

  it("a plain booking has no department", async () => {
    const dept = await createDepartment();
    const head = await createUser({ role: "DEPARTMENT_HEAD", departmentId: dept.id });
    const room = await createAsset({ isBookable: true });
    signInAs(head);

    const res = await reserve(room.id, 9);
    expect(res.status).toBe(201);
    expect(res.body.booking.onBehalfOfDeptId).toBeNull();
  });

  it("anyone who is not a Department Head is refused, and nothing is booked", async () => {
    const dept = await createDepartment();
    const room = await createAsset({ isBookable: true });
    for (const role of ["EMPLOYEE", "ASSET_MANAGER", "ADMIN"] as const) {
      signInAs(await createUser({ role, departmentId: dept.id }));
      expect((await reserve(room.id, 9, { onBehalfOfDepartment: true })).status).toBe(403);
    }
    expect(await prisma.resourceBooking.count()).toBe(0);
  });

  it("a Department Head without a department is refused", async () => {
    const head = await createUser({ role: "DEPARTMENT_HEAD", departmentId: null });
    const room = await createAsset({ isBookable: true });
    signInAs(head);
    expect((await reserve(room.id, 9, { onBehalfOfDepartment: true })).status).toBe(403);
  });
});
