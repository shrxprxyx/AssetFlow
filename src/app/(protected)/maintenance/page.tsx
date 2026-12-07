"use client";

import { useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { PhotoField } from "@/components/photo-field";
import { Pager } from "@/components/pager";
import { SearchSelect } from "@/components/search-select";
import { cn } from "@/utils/utils";

type MaintenanceRequest = {
  id: number;
  assetId: number;
  description: string;
  priority: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  status: "PENDING" | "APPROVED" | "REJECTED" | "IN_PROGRESS" | "RESOLVED";
  technicianId: number | null;
  resolutionNotes: string | null;
  photoUrl?: string | null;
  asset: { assetTag: string; name: string };
  requester: { firstName: string; lastName: string };
  technician?: { firstName: string; lastName: string } | null;
};

type Person = { id: number; firstName: string; lastName: string; email: string };

type AssetOption = { id: number; assetTag: string; name: string; status: string };

// The most the API returns in one page. The board shows one page of requests at a time.
const PAGE_SIZE = 100;
// Lost, retired and disposed assets can't be maintained.
const NOT_MAINTAINABLE = ["LOST", "RETIRED", "DISPOSED"];

const PRIORITY_STYLES: Record<string, string> = {
  LOW: "bg-muted text-muted-foreground",
  MEDIUM: "bg-blue-500/15 text-blue-600 dark:text-blue-400",
  HIGH: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  CRITICAL: "bg-destructive/15 text-destructive",
};

type Stage = "PENDING" | "APPROVED" | "TECHNICIAN_ASSIGNED" | "IN_PROGRESS" | "RESOLVED" | "REJECTED";

const COLUMNS: { stage: Stage; title: string }[] = [
  { stage: "PENDING", title: "Pending" },
  { stage: "APPROVED", title: "Approved" },
  { stage: "TECHNICIAN_ASSIGNED", title: "Technician Assigned" },
  { stage: "IN_PROGRESS", title: "In Progress" },
  { stage: "RESOLVED", title: "Resolved" },
  { stage: "REJECTED", title: "Rejected" },
];

function stageOf(r: MaintenanceRequest): Stage {
  if (r.status === "PENDING") return "PENDING";
  if (r.status === "REJECTED") return "REJECTED";
  if (r.status === "APPROVED") return r.technicianId ? "TECHNICIAN_ASSIGNED" : "APPROVED";
  if (r.status === "IN_PROGRESS") return "IN_PROGRESS";
  return "RESOLVED";
}

export default function MaintenancePage() {
  const { data: session } = useSession();
  const isManager = session?.user?.role === "ASSET_MANAGER" || session?.user?.role === "ADMIN";
  const userId = Number(session?.user?.id);
  // A manager, or the technician assigned to that request, can start and resolve it.
  const canWork = (r: MaintenanceRequest) => isManager || (r.technicianId !== null && r.technicianId === userId);

  const [requests, setRequests] = useState<MaintenanceRequest[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  // Chosen in the raise form (found by searching, so any asset can be picked).
  const [asset, setAsset] = useState<AssetOption | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [form, setForm] = useState({ description: "", priority: "MEDIUM", photoUrl: "" });
  const [submitting, setSubmitting] = useState(false);

  // Per-card ephemeral inputs (technician to assign, resolution notes to resolve)
  const [technicianPicks, setTechnicianPicks] = useState<Record<number, Person | null>>({});
  const [resolutionInputs, setResolutionInputs] = useState<Record<number, string>>({});
  const [actingOn, setActingOn] = useState<number | null>(null);

  async function refetch() {
    setLoading(true);
    try {
      const res = await fetch(`/api/maintenance-requests?page=${page}&pageSize=${PAGE_SIZE}`);
      const data = await res.json();
      const count = data.total ?? 0;
      // The page we were on no longer exists (the list shrank): go to the last one.
      if ((data.data ?? []).length === 0 && count > 0 && page > 1) {
        setPage(Math.ceil(count / PAGE_SIZE));
        return;
      }
      setRequests(data.data ?? []);
      setTotal(count);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);

  async function raiseRequest() {
    setError("");
    setSubmitting(true);
    try {
      const res = await fetch("/api/maintenance-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          assetId: asset!.id,
          description: form.description,
          priority: form.priority,
          photoUrl: form.photoUrl || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.message ?? "Couldn't raise the request");
        return;
      }
      setAsset(null);
      setForm({ description: "", priority: "MEDIUM", photoUrl: "" });
      refetch();
    } finally {
      setSubmitting(false);
    }
  }

  async function patchRequest(id: number, body: Record<string, unknown>) {
    setError("");
    setActingOn(id);
    try {
      const res = await fetch(`/api/maintenance-requests/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.message ?? "That transition failed");
        return;
      }
      refetch();
    } finally {
      setActingOn(null);
    }
  }

  return (
    <div className="space-y-6 sm:space-y-8">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold text-foreground mb-2">
          Maintenance Management
        </h1>
        <p className="text-sm sm:text-base text-muted-foreground">
          Manage maintenance requests through approval workflow
        </p>
      </div>

      {/* Raise request */}
      <Card>
        <CardContent className="pt-6">
          <h2 className="text-sm font-semibold text-foreground mb-3">Raise a request</h2>
          <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2 sm:gap-3">
            <SearchSelect<AssetOption>
              endpoint="/api/assets/lookup"
              value={asset}
              onChange={setAsset}
              filter={(a) => !NOT_MAINTAINABLE.includes(a.status)}
              label={(a) => `${a.assetTag} — ${a.name}`}
              placeholder="Type the tag or name of the asset"
              className="w-full sm:w-64"
            />
            <input
              type="text"
              placeholder="Describe the issue…"
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className="h-10 flex-1 rounded-lg border border-border bg-background px-3 text-sm text-foreground"
            />
            <select
              value={form.priority}
              onChange={(e) => setForm({ ...form, priority: e.target.value })}
              className="h-10 cursor-pointer rounded-lg border border-border bg-background px-3 text-sm text-foreground w-full sm:w-36"
            >
              <option value="LOW" className="cursor-pointer">Low</option>
              <option value="MEDIUM" className="cursor-pointer">Medium</option>
              <option value="HIGH" className="cursor-pointer">High</option>
              <option value="CRITICAL" className="cursor-pointer">Critical</option>
            </select>
            <Button
              onClick={raiseRequest}
              disabled={submitting || !asset || !form.description}
              className="w-full sm:w-auto cursor-pointer"
            >
              {submitting ? "Raising…" : "Raise Request"}
            </Button>
          </div>
          <PhotoField
            value={form.photoUrl}
            onChange={(photoUrl) => setForm({ ...form, photoUrl })}
            label="Photo of the problem (optional)"
            className="mt-3 sm:max-w-md"
          />
          {error && <p className="text-sm text-destructive mt-3">{error}</p>}
        </CardContent>
      </Card>

      {/* Kanban board */}
      {loading ? (
        <p className="text-muted-foreground text-sm">Loading requests…</p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-6 gap-4">
          {COLUMNS.map((col) => {
            const cardsInColumn = requests.filter((r) => stageOf(r) === col.stage);
            return (
              <div key={col.stage} className="space-y-3">
                <div className="flex items-center justify-between px-1">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    {col.title}
                  </h3>
                  <span className="text-xs text-muted-foreground">{cardsInColumn.length}</span>
                </div>

                <div className="space-y-3">
                  {cardsInColumn.map((r) => (
                    <Card key={r.id} className="p-4">
                      <div className="flex items-start justify-between gap-2 mb-2">
                        <span className="text-sm font-medium text-foreground">
                          <span className="block text-xs text-muted-foreground">{r.asset.assetTag}</span>
                          {r.asset.name}
                        </span>
                        <span
                          className={cn(
                            "shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium",
                            PRIORITY_STYLES[r.priority]
                          )}
                        >
                          {r.priority}
                        </span>
                      </div>
                      <p className="text-sm text-muted-foreground mb-2">{r.description}</p>
                      {r.photoUrl && (
                        <a href={r.photoUrl} target="_blank" rel="noreferrer" className="mb-2 block">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={r.photoUrl}
                            alt="Photo of the problem"
                            className="h-28 w-full rounded-lg border border-border object-cover"
                          />
                        </a>
                      )}
                      <p className="text-xs text-muted-foreground mb-3">
                        Raised by {r.requester.firstName} {r.requester.lastName}
                        {r.technician && (
                          <>
                            <br />
                            Technician:{" "}
                            {r.technicianId === userId
                              ? "you"
                              : `${r.technician.firstName} ${r.technician.lastName}`}
                          </>
                        )}
                      </p>

                      {isManager && col.stage === "PENDING" && (
                        <div className="flex gap-2">
                          <Button
                            className="cursor-pointer"
                            size="sm"
                            disabled={actingOn === r.id}
                            onClick={() => patchRequest(r.id, { status: "APPROVED" })}
                          >
                            Approve
                          </Button>
                          <Button
                            className="cursor-pointer"
                            size="sm"
                            variant="destructive"
                            disabled={actingOn === r.id}
                            onClick={() => patchRequest(r.id, { status: "REJECTED" })}
                          >
                            Reject
                          </Button>
                        </div>
                      )}

                      {isManager && col.stage === "APPROVED" && (
                        <div className="flex flex-col gap-2">
                          <SearchSelect<Person>
                            endpoint="/api/employees"
                            params={{ status: "ACTIVE" }}
                            value={technicianPicks[r.id] ?? null}
                            onChange={(p) => setTechnicianPicks({ ...technicianPicks, [r.id]: p })}
                            label={(p) => `${p.firstName} ${p.lastName} — ${p.email}`}
                            placeholder="Search technician by name or email"
                          />
                          <Button
                            className="cursor-pointer"
                            size="sm"
                            disabled={actingOn === r.id || !technicianPicks[r.id]}
                            onClick={() => patchRequest(r.id, { technicianId: technicianPicks[r.id]!.id })}
                          >
                            Assign
                          </Button>
                        </div>
                      )}

                      {canWork(r) && col.stage === "TECHNICIAN_ASSIGNED" && (
                        <Button
                          className="cursor-pointer"
                          size="sm"
                          disabled={actingOn === r.id}
                          onClick={() => patchRequest(r.id, { status: "IN_PROGRESS" })}
                        >
                          Start Work
                        </Button>
                      )}

                      {canWork(r) && col.stage === "IN_PROGRESS" && (
                        <div className="flex flex-col gap-2">
                          <textarea
                            placeholder="Resolution notes…"
                            value={resolutionInputs[r.id] ?? ""}
                            onChange={(e) =>
                              setResolutionInputs({ ...resolutionInputs, [r.id]: e.target.value })
                            }
                            className="rounded-lg border border-border bg-background px-2 py-1.5 text-xs text-foreground resize-none"
                            rows={2}
                          />
                          <Button
                            className="cursor-pointer"
                            size="sm"
                            disabled={actingOn === r.id}
                            onClick={() =>
                              patchRequest(r.id, {
                                status: "RESOLVED",
                                resolutionNotes: resolutionInputs[r.id] || undefined,
                              })
                            }
                          >
                            Resolve
                          </Button>
                        </div>
                      )}

                      {col.stage === "RESOLVED" && r.resolutionNotes && (
                        <p className="text-xs text-muted-foreground italic">&quot;{r.resolutionNotes}&quot;</p>
                      )}
                    </Card>
                  ))}

                  {cardsInColumn.length === 0 && (
                    <p className="text-xs text-muted-foreground/70 px-1">No requests</p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Pager page={page} pageSize={PAGE_SIZE} total={total} onPageChange={setPage} disabled={loading} noun="requests" />
    </div>
  );
}
