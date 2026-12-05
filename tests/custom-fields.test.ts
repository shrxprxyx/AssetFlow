import { describe, it, expect, beforeEach } from "vitest";
import { POST as createCategory, PUT as updateCategory } from "@/app/api/asset-categories/route";
import { POST as createAsset } from "@/app/api/assets/route";
import { PATCH as patchAsset, GET as getAsset } from "@/app/api/assets/[id]/route";
import { checkCustomValues, keyFromLabel, type CustomField } from "@/utils/customFields";
import { prisma } from "@/services/prisma";
import { resetDb, createUser } from "./helpers/db";
import { signInAs } from "./helpers/auth";
import { call, jsonRequest } from "./helpers/http";

const warranty: CustomField = { key: "warranty_months", label: "Warranty (months)", type: "number", required: true };
const bought: CustomField = { key: "bought_on", label: "Bought on", type: "date", required: false };
const model: CustomField = { key: "model", label: "Model", type: "text", required: false };

describe("checkCustomValues", () => {
  it("keeps clean values, drops blanks, and converts numbers", () => {
    const r = checkCustomValues([warranty, bought, model], { warranty_months: "24", bought_on: "2030-02-01", model: "  " });
    expect(r).toEqual({ ok: true, values: { warranty_months: 24, bought_on: "2030-02-01" } });
  });

  it("refuses a missing required field, a wrong type, a bad date and an unknown key", () => {
    expect(checkCustomValues([warranty], {})).toMatchObject({ ok: false, message: "Warranty (months) is required" });
    expect(checkCustomValues([warranty], { warranty_months: "abc" })).toMatchObject({ ok: false });
    expect(checkCustomValues([bought], { bought_on: "2030-02-31" })).toMatchObject({ ok: false });
    expect(checkCustomValues([bought], { bought_on: "01/02/2030" })).toMatchObject({ ok: false });
    expect(checkCustomValues([model], { nope: 1 })).toMatchObject({ ok: false });
  });

  it("makes a key from a label", () => {
    expect(keyFromLabel("Warranty (months)")).toBe("warranty_months");
    expect(keyFromLabel("3rd party")).toBe("f_3rd_party");
  });
});

describe("category custom fields through the API", () => {
  let manager: Awaited<ReturnType<typeof createUser>>;
  let categoryId: number;

  const register = (body: Record<string, unknown>) =>
    call(createAsset, "POST", "/api/assets", { name: "Laptop", categoryId, ...body });
  const edit = async (id: number, body: unknown) => {
    const res = await patchAsset(jsonRequest(`/api/assets/${id}`, "PATCH", body), { params: Promise.resolve({ id: String(id) }) });
    return { status: res.status, body: await res.json() };
  };
  const read = async (id: number) =>
    (await (await getAsset(jsonRequest("/x", "GET") as never, { params: Promise.resolve({ id: String(id) }) })).json());

  beforeEach(async () => {
    await resetDb();
    manager = await createUser({ role: "ASSET_MANAGER" });
    signInAs(manager);
    const res = await call(createCategory, "POST", "/api/asset-categories", {
      name: "Electronics",
      customFields: [warranty, model],
    });
    expect(res.status).toBe(201);
    categoryId = res.body.id;
  });

  it("rejects bad field definitions", async () => {
    const dup = await call(createCategory, "POST", "/api/asset-categories", { name: "X", customFields: [model, model] });
    expect(dup.status).toBe(400);
    const badType = await call(createCategory, "POST", "/api/asset-categories", {
      name: "Y",
      customFields: [{ key: "a", label: "A", type: "file", required: false }],
    });
    expect(badType.status).toBe(400);
  });

  it("stores the asset's values and returns them", async () => {
    const res = await register({ customValues: { warranty_months: 24, model: "T14" } });

    expect(res.status).toBe(201);
    expect((await read(res.body.id)).customValues).toEqual({ warranty_months: 24, model: "T14" });
  });

  it("refuses an asset without a required value, with a wrong type, or with an unknown field", async () => {
    expect((await register({})).status).toBe(400);
    expect((await register({ customValues: { warranty_months: "soon" } })).status).toBe(400);
    expect((await register({ customValues: { warranty_months: 12, colour: "red" } })).status).toBe(400);
    expect(await prisma.asset.count()).toBe(0);
  });

  it("editing other fields leaves the values alone; editing values replaces them", async () => {
    const id = (await register({ customValues: { warranty_months: 24, model: "T14" } })).body.id;

    expect((await edit(id, { name: "Renamed" })).status).toBe(200);
    expect((await read(id)).customValues).toEqual({ warranty_months: 24, model: "T14" });

    expect((await edit(id, { customValues: { warranty_months: 36 } })).status).toBe(200);
    expect((await read(id)).customValues).toEqual({ warranty_months: 36 });

    expect((await edit(id, { customValues: {} })).status).toBe(400); // required field left out
  });

  it("changing category needs values for the new category's fields", async () => {
    const id = (await register({ customValues: { warranty_months: 24 } })).body.id;
    const other = (await call(createCategory, "POST", "/api/asset-categories", { name: "Furniture" })).body.id;
    const strict = (await call(createCategory, "POST", "/api/asset-categories", { name: "Vehicles", customFields: [warranty] })).body.id;

    expect((await edit(id, { categoryId: other })).status).toBe(200);
    expect((await read(id)).customValues).toEqual({});

    expect((await edit(id, { categoryId: strict })).status).toBe(400);
    expect((await edit(id, { categoryId: strict, customValues: { warranty_months: 6 } })).status).toBe(200);
  });

  it("changing a category's fields does not touch existing assets", async () => {
    const id = (await register({ customValues: { warranty_months: 24 } })).body.id;

    const res = await call(updateCategory, "PUT", "/api/asset-categories", { id: categoryId, customFields: [model] });

    expect(res.status).toBe(200);
    expect((await read(id)).customValues).toEqual({ warranty_months: 24 });
  });
});

describe("a field removed from its category", () => {
  it("does not block editing an asset that still holds a value for it", async () => {
    await resetDb();
    signInAs(await createUser({ role: "ASSET_MANAGER" }));
    const cat = (await call(createCategory, "POST", "/api/asset-categories", { name: "E", customFields: [warranty, model] })).body.id;
    const id = (await call(createAsset, "POST", "/api/assets", { name: "L", categoryId: cat, customValues: { warranty_months: 12, model: "A" } })).body.id;
    await call(updateCategory, "PUT", "/api/asset-categories", { id: cat, customFields: [warranty] });

    const res = await patchAsset(
      jsonRequest(`/api/assets/${id}`, "PATCH", { customValues: { warranty_months: 18, model: "A" } }),
      { params: Promise.resolve({ id: String(id) }) }
    );

    expect(res.status).toBe(200);
    expect((await prisma.asset.findUniqueOrThrow({ where: { id } })).customValues).toEqual({ warranty_months: 18 });
  });
});
