"use client";

import { Button } from "@/components/ui/button";
import { FIELD_TYPES, MAX_FIELDS_PER_CATEGORY, type CustomField } from "@/utils/customFields";

/** A field being edited: a new one has no key yet (see withKeys). */
export type DraftField = Omit<CustomField, "key"> & { key?: string };

const input =
  "h-9 px-3 rounded-lg bg-background border border-border text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-3 focus:ring-ring/50";

export function CategoryFieldsEditor({
  fields,
  onChange,
}: {
  fields: DraftField[];
  onChange: (fields: DraftField[]) => void;
}) {
  const update = (i: number, patch: Partial<DraftField>) =>
    onChange(fields.map((f, j) => (j === i ? { ...f, ...patch } : f)));

  return (
    <div className="space-y-2">
      <p className="text-xs font-medium text-muted-foreground">Extra fields for assets in this category</p>
      {fields.map((f, i) => (
        <div key={f.key ?? `new-${i}`} className="flex flex-wrap items-center gap-2">
          <input
            aria-label="Field name"
            placeholder="Field name (e.g. Warranty months)"
            value={f.label}
            onChange={(e) => update(i, { label: e.target.value })}
            className={`${input} flex-1 min-w-48`}
          />
          <select
            aria-label="Field type"
            value={f.type}
            onChange={(e) => update(i, { type: e.target.value as DraftField["type"] })}
            className={input}
          >
            {FIELD_TYPES.map((t) => (
              <option key={t} value={t}>
                {t[0].toUpperCase() + t.slice(1)}
              </option>
            ))}
          </select>
          <label className="flex items-center gap-1.5 text-sm text-foreground">
            <input
              type="checkbox"
              checked={f.required}
              onChange={(e) => update(i, { required: e.target.checked })}
              className="h-4 w-4 rounded border-border"
            />
            Required
          </label>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="cursor-pointer"
            onClick={() => onChange(fields.filter((_, j) => j !== i))}
          >
            Remove
          </Button>
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="cursor-pointer"
        disabled={fields.length >= MAX_FIELDS_PER_CATEGORY}
        onClick={() => onChange([...fields, { label: "", type: "text", required: false }])}
      >
        + Add field
      </Button>
    </div>
  );
}
