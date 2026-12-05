import { z } from "zod";

/**
 * Category-specific fields (problem statement, Screen 3 Tab B): a category
 * defines extra fields such as "Warranty (months)", and each asset in it keeps
 * its values in `Asset.customValues`, keyed by the field's `key`.
 */

export const FIELD_TYPES = ["text", "number", "date"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

export const MAX_FIELDS_PER_CATEGORY = 20;
const MAX_TEXT_LENGTH = 500;

export const customFieldSchema = z.object({
  /** Stable id for stored values. Set once, so renaming the label keeps the data. */
  key: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, "Field key must be lowercase letters, digits or _"),
  label: z.string().trim().min(1, "Field name required").max(60),
  type: z.enum(FIELD_TYPES),
  required: z.boolean().default(false),
});

export const customFieldsSchema = z
  .array(customFieldSchema)
  .max(MAX_FIELDS_PER_CATEGORY, `At most ${MAX_FIELDS_PER_CATEGORY} fields per category`)
  .refine((fields) => new Set(fields.map((f) => f.key)).size === fields.length, {
    message: "Two fields have the same key",
  });

export type CustomField = z.infer<typeof customFieldSchema>;
export type CustomValues = Record<string, string | number>;

/** "Warranty (months)" -> "warranty_months": how the form makes a key for a new field. */
export function keyFromLabel(label: string): string {
  const slug = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  return /^[a-z]/.test(slug) ? slug : `f_${slug}`.slice(0, 40);
}

export type ValuesResult =
  | { ok: true; values: CustomValues }
  | { ok: false; message: string };

const isoDate = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Checks `input` against a category's field definitions and returns the clean
 * values to store. Unknown keys are refused, blanks are dropped, and a missing
 * required field is an error.
 */
export function checkCustomValues(fields: CustomField[], input: unknown): ValuesResult {
  if (input === undefined || input === null) input = {};
  if (typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, message: "customValues must be an object" };
  }
  const given = input as Record<string, unknown>;
  const byKey = new Map(fields.map((f) => [f.key, f]));

  for (const key of Object.keys(given)) {
    if (!byKey.has(key)) return { ok: false, message: `This category has no field "${key}"` };
  }

  const values: CustomValues = {};
  for (const field of fields) {
    const raw = given[field.key];
    const blank = raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "");
    if (blank) {
      if (field.required) return { ok: false, message: `${field.label} is required` };
      continue;
    }
    if (field.type === "number") {
      const n = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : NaN;
      if (!Number.isFinite(n)) return { ok: false, message: `${field.label} must be a number` };
      values[field.key] = n;
    } else if (field.type === "date") {
      const d = typeof raw === "string" ? raw.trim() : "";
      if (!isoDate.test(d) || Number.isNaN(Date.parse(d)) || new Date(d).toISOString().slice(0, 10) !== d) {
        return { ok: false, message: `${field.label} must be a date (YYYY-MM-DD)` };
      }
      values[field.key] = d;
    } else {
      if (typeof raw !== "string") return { ok: false, message: `${field.label} must be text` };
      const t = raw.trim();
      if (t.length > MAX_TEXT_LENGTH) {
        return { ok: false, message: `${field.label} can be at most ${MAX_TEXT_LENGTH} characters` };
      }
      values[field.key] = t;
    }
  }
  return { ok: true, values };
}

/**
 * Gives every field a key. Existing keys are kept, so renaming a label never
 * orphans stored values; a new field gets one made from its label.
 */
export function withKeys(fields: Array<Omit<CustomField, "key"> & { key?: string }>): CustomField[] {
  const used = new Set(fields.map((f) => f.key).filter(Boolean) as string[]);
  return fields.map((f) => {
    if (f.key) return f as CustomField;
    const base = keyFromLabel(f.label);
    let key = base;
    for (let n = 2; used.has(key); n++) key = `${base.slice(0, 37)}_${n}`;
    used.add(key);
    return { ...f, key };
  });
}
