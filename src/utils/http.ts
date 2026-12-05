import { NextResponse } from "next/server";
import type { ZodError } from "zod";

/** A failure a service throws on purpose: the status to answer with and the JSON body to send. */
export type HttpError = { status: number; body: Record<string, unknown> };

export function isHttpError(e: unknown): e is HttpError {
  if (typeof e !== "object" || e === null) return false;
  const { status, body } = e as Partial<HttpError>;
  return typeof status === "number" && typeof body === "object" && body !== null;
}

export function validationError(err: ZodError) {
  const issue = err.issues[0];
  return NextResponse.json(
    { error: "validation_error", message: issue.message, field: issue.path[0] },
    { status: 400 }
  );
}

export async function readJson(
  req: Request
): Promise<{ ok: true; body: unknown } | { ok: false; response: NextResponse }> {
  try {
    return { ok: true, body: await req.json() };
  } catch {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "invalid_json", message: "Request body must be valid JSON" },
        { status: 400 }
      ),
    };
  }
}