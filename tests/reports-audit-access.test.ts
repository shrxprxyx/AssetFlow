import { describe, it, expect, beforeEach } from "vitest";
import { GET as reports } from "@/app/api/reports/route";
import { GET as heatmap } from "@/app/api/reports/heatmap/route";
import { GET as listCycles } from "@/app/api/audit-cycles/route";
import { GET as cycleDetail } from "@/app/api/audit-cycles/[id]/route";
import { GET as discrepancies } from "@/app/api/audit-cycles/[id]/discrepancies/route";
import { prisma } from "@/services/prisma";
import { resetDb, createUser } from "./helpers/db";
import { signInAs } from "./helpers/auth";
import { jsonRequest } from "./helpers/http";

type U = Awaited<ReturnType<typeof createUser>>;
const ctx = (id: number) => ({ params: Promise.resolve({ id: String(id) }) });

describe("reports and audit cycles by role", () => {
  let admin: U, manager: U, head: U;
  let mine: number, other: number;

  beforeEach(async () => {
    await resetDb();
    admin = await createUser({ role: "ADMIN" });
    manager = await createUser({ role: "ASSET_MANAGER" });
    head = await createUser({ role: "DEPARTMENT_HEAD" });
    const make = (name: string) =>
      prisma.auditCycle.create({
        data: { name, scopeType: "ALL", startDate: new Date(), endDate: new Date(Date.now() + 86_400_000), createdBy: admin.id },
      });
    mine = (await make("Mine")).id;
    other = (await make("Other")).id;
    await prisma.auditAssignment.create({ data: { cycleId: mine, auditorId: head.id } });
  });

  it("reports and the heatmap are for Admin and Asset Manager only", async () => {
    for (const [user, status] of [[admin, 200], [manager, 200], [head, 403]] as const) {
      signInAs(user);
      expect((await reports()).status).toBe(status);
      expect((await heatmap(jsonRequest("/api/reports/heatmap", "GET") as never)).status).toBe(status);
    }
  });

  it("a Department Head sees only the cycles they are assigned to", async () => {
    signInAs(head);
    const list = await (await listCycles(jsonRequest("/api/audit-cycles", "GET") as never)).json();
    expect(list.data.map((c: { id: number }) => c.id)).toEqual([mine]);
    expect(list.total).toBe(1);

    expect((await cycleDetail(jsonRequest("/", "GET") as never, ctx(mine))).status).toBe(200);
    expect((await cycleDetail(jsonRequest("/", "GET") as never, ctx(other))).status).toBe(404);
    expect((await discrepancies(jsonRequest("/", "GET") as never, ctx(mine))).status).toBe(200);
    expect((await discrepancies(jsonRequest("/", "GET") as never, ctx(other))).status).toBe(404);
  });

  it("Admin and Asset Manager still see every cycle", async () => {
    for (const user of [admin, manager]) {
      signInAs(user);
      const list = await (await listCycles(jsonRequest("/api/audit-cycles", "GET") as never)).json();
      expect(list.total).toBe(2);
      expect((await cycleDetail(jsonRequest("/", "GET") as never, ctx(other))).status).toBe(200);
    }
  });
});
