import { describe, it, expect, beforeEach } from "vitest";
import { GET as lookup } from "@/app/api/assets/lookup/route";
import { prisma } from "@/services/prisma";
import { resetDb, createUser, createAsset } from "./helpers/db";
import { signInAs, signOut } from "./helpers/auth";
import { call } from "./helpers/http";

// The transfer-request and maintenance forms have to find an asset the person
// does not hold. The lookup lets them do that without showing who holds it.

describe("GET /api/assets/lookup", () => {
  beforeEach(resetDb);

  async function setup() {
    const [me, colleague] = await Promise.all([createUser(), createUser()]);
    const mine = await createAsset({ status: "ALLOCATED", name: "Projector mine" });
    const theirs = await createAsset({ status: "ALLOCATED", name: "Projector theirs", location: "Room 9" });
    const spare = await createAsset({ status: "AVAILABLE", name: "Spare cable" });
    await prisma.allocation.create({ data: { assetId: mine.id, holderId: me.id, holderType: "EMPLOYEE", status: "ACTIVE" } });
    await prisma.allocation.create({ data: { assetId: theirs.id, holderId: colleague.id, holderType: "EMPLOYEE", status: "ACTIVE" } });
    return { me, colleague, mine, theirs, spare };
  }

  it("finds an asset someone else holds, showing only its tag, name and status", async () => {
    const { me, theirs } = await setup();
    signInAs(me);

    const res = await call(lookup, "GET", "/api/assets/lookup?q=Projector");
    expect(res.status).toBe(200);
    const found = res.body.data.find((a: { id: number }) => a.id === theirs.id);
    expect(found).toBeDefined();
    // Nothing about who holds it, where it is, or what it cost.
    expect(Object.keys(found).sort()).toEqual(["assetTag", "heldByMe", "id", "name", "status"]);
    expect(found.heldByMe).toBe(false);
  });

  it("marks the caller's own assets so a form can hide them", async () => {
    const { me, mine } = await setup();
    signInAs(me);

    const res = await call(lookup, "GET", "/api/assets/lookup?q=Projector");
    expect(res.body.data.find((a: { id: number }) => a.id === mine.id).heldByMe).toBe(true);
  });

  it("matches on the tag as well as the name", async () => {
    const { me, spare } = await setup();
    signInAs(me);

    const res = await call(lookup, "GET", `/api/assets/lookup?q=${spare.assetTag}`);
    expect(res.body.data.map((a: { id: number }) => a.id)).toEqual([spare.id]);
  });

  it("does not search by serial number or location", async () => {
    const { me } = await setup();
    signInAs(me);

    const res = await call(lookup, "GET", "/api/assets/lookup?q=Room%209");
    expect(res.body.data).toEqual([]);
  });

  it("answers an empty list, not an error, until at least two characters are typed", async () => {
    const { me } = await setup();
    signInAs(me);

    for (const url of ["/api/assets/lookup", "/api/assets/lookup?q=", "/api/assets/lookup?q=P", "/api/assets/lookup?q=%20%20"]) {
      const res = await call(lookup, "GET", url);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ data: [], total: 0 });
    }
  });

  it("can be narrowed to a status, and rejects one that does not exist", async () => {
    const { me, spare } = await setup();
    signInAs(me);

    const available = await call(lookup, "GET", "/api/assets/lookup?q=a&status=AVAILABLE");
    expect(available.body.data.map((a: { id: number }) => a.id)).toEqual([]); // one letter is too short
    const spares = await call(lookup, "GET", "/api/assets/lookup?q=Spare&status=AVAILABLE");
    expect(spares.body.data.map((a: { id: number }) => a.id)).toEqual([spare.id]);
    expect((await call(lookup, "GET", "/api/assets/lookup?q=Spare&status=NOPE")).status).toBe(400);
  });

  it("returns at most 20 matches but reports how many there are", async () => {
    const { me } = await setup();
    for (let i = 0; i < 25; i++) await createAsset({ name: `Chair ${i}` });
    signInAs(me);

    const res = await call(lookup, "GET", "/api/assets/lookup?q=Chair");
    expect(res.body.data).toHaveLength(20);
    expect(res.body.total).toBe(25);
  });

  it("requires a signed-in user", async () => {
    signOut();
    expect((await call(lookup, "GET", "/api/assets/lookup?q=Projector")).status).toBe(401);
  });
});
