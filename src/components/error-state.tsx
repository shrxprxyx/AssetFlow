"use client";

import { Button } from "@/components/ui/button";

/** A load that failed: what went wrong, and a way to try again. */
export function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="flex flex-col items-start gap-3 rounded-lg border border-dashed border-destructive/60 bg-destructive/10 p-4 text-sm text-destructive"
    >
      <p>{message}</p>
      <Button variant="outline" size="sm" className="cursor-pointer" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}
