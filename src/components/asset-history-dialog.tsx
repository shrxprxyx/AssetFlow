"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { fetchJson } from "@/utils/fetchJson";

type Person = { id: number; firstName: string; lastName: string } | null;
type AllocationRow = {
  id: number;
  status: string;
  allocatedDate: string;
  expectedReturnDate: string | null;
  returnedDate: string | null;
  returnCondition: string | null;
  returnNotes: string | null;
  holder: Person;
  holderDept: { id: number; name: string } | null;
};
type MaintenanceRow = {
  id: number;
  description: string;
  priority: string;
  status: string;
  createdAt: string;
  resolvedAt: string | null;
  resolutionNotes: string | null;
  requester: Person;
  technician: Person;
};
type Records = { allocations: AllocationRow[]; maintenance: MaintenanceRow[] };

const name = (p: Person) => (p ? `${p.firstName} ${p.lastName}` : "—");
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString() : "—");
const label = (s: string) => s.replace(/_/g, " ").toLowerCase();

/** An asset's allocation history and maintenance history (Screen 4). */
export function AssetHistoryDialog({
  asset,
  onClose,
}: {
  asset: { id: number; assetTag: string; name: string };
  onClose: () => void;
}) {
  const [records, setRecords] = useState<Records | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    fetchJson<Records>(`/api/assets/${asset.id}/records`)
      .then((r) => !cancelled && setRecords(r))
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [asset.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`History of ${asset.assetTag}`}
        className="max-h-[85vh] w-full max-w-2xl space-y-4 overflow-y-auto rounded-xl border border-border bg-card p-5 shadow-lg"
      >
        <div>
          <h2 className="text-lg font-semibold">{asset.name}</h2>
          <p className="text-sm text-muted-foreground">{asset.assetTag}: allocation and maintenance history</p>
        </div>

        {error && <p className="text-sm text-destructive">{error}</p>}
        {!records && !error && <p className="text-sm text-muted-foreground">Loading…</p>}

        {records && (
          <>
            <section className="space-y-2">
              <h3 className="text-sm font-medium">Allocations</h3>
              {records.allocations.length === 0 && <p className="text-sm text-muted-foreground">Never allocated.</p>}
              <ul className="space-y-2">
                {records.allocations.map((a) => (
                  <li key={a.id} className="rounded-md border border-border p-3 text-sm">
                    <div className="font-medium">
                      {a.holder ? name(a.holder) : a.holderDept?.name ?? "—"}{" "}
                      <span className="font-normal text-muted-foreground">({label(a.status)})</span>
                    </div>
                    <div className="text-muted-foreground">
                      From {day(a.allocatedDate)}
                      {a.expectedReturnDate && ` · due ${day(a.expectedReturnDate)}`}
                      {a.returnedDate && ` · returned ${day(a.returnedDate)}`}
                      {a.returnCondition && ` · condition ${label(a.returnCondition)}`}
                    </div>
                    {a.returnNotes && <div className="mt-1">{a.returnNotes}</div>}
                  </li>
                ))}
              </ul>
            </section>

            <section className="space-y-2">
              <h3 className="text-sm font-medium">Maintenance</h3>
              {records.maintenance.length === 0 && <p className="text-sm text-muted-foreground">No maintenance requests.</p>}
              <ul className="space-y-2">
                {records.maintenance.map((m) => (
                  <li key={m.id} className="rounded-md border border-border p-3 text-sm">
                    <div className="font-medium">
                      {m.description}{" "}
                      <span className="font-normal text-muted-foreground">
                        ({label(m.status)}, {label(m.priority)} priority)
                      </span>
                    </div>
                    <div className="text-muted-foreground">
                      Raised {day(m.createdAt)} by {name(m.requester)}
                      {m.technician && ` · technician ${name(m.technician)}`}
                      {m.resolvedAt && ` · resolved ${day(m.resolvedAt)}`}
                    </div>
                    {m.resolutionNotes && <div className="mt-1">{m.resolutionNotes}</div>}
                  </li>
                ))}
              </ul>
            </section>
          </>
        )}

        <div className="flex justify-end">
          <Button variant="outline" className="cursor-pointer" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </div>
  );
}
