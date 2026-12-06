import { NextRequest, NextResponse } from "next/server";
import { bookingSchema } from "@/utils/schemas";
import { createBooking, getBookingsForResource } from "@/services/bookings";
import { requireAuth, requireWriteAuth } from "@/services/guards";
import { isHttpError, readJson, validationError } from "@/utils/http";

// The longest window a caller may ask for: a day, with room for a daylight-saving change.
const MAX_WINDOW_MS = 48 * 3_600_000;

export async function GET(req: NextRequest) {
  const guard = await requireAuth();
  if (!guard.ok) return guard.response;

  const { searchParams } = new URL(req.url);
  const resourceId = Number(searchParams.get("resourceId"));
  const fromParam = searchParams.get("from");
  const toParam = searchParams.get("to");
  const dateParam = searchParams.get("date");

  const invalid = (message: string, field: string) =>
    NextResponse.json({ error: "validation_error", message, field }, { status: 400 });

  if (!Number.isInteger(resourceId) || resourceId <= 0) {
    return invalid("resourceId and a day (date, or from and to) are required", "resourceId");
  }

  let from: Date;
  let to: Date;
  if (fromParam && toParam) {
    // The browser sends the start and end of the viewer's own day.
    from = new Date(fromParam);
    to = new Date(toParam);
    if (
      Number.isNaN(from.getTime()) ||
      Number.isNaN(to.getTime()) ||
      to <= from ||
      to.getTime() - from.getTime() > MAX_WINDOW_MS
    ) {
      return invalid("from and to must be times, with to after from and at most 48 hours apart", "from");
    }
  } else if (dateParam) {
    // A bare date means that calendar day in UTC, so the answer never depends on the server's timezone.
    const day = new Date(dateParam);
    if (Number.isNaN(day.getTime())) {
      return invalid("date must be a valid date, e.g. 2026-12-01", "date");
    }
    from = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate()));
    to = new Date(from.getTime() + 24 * 3_600_000);
  } else {
    return invalid("resourceId and a day (date, or from and to) are required", "resourceId");
  }

  const bookings = await getBookingsForResource(resourceId, from, to);
  return NextResponse.json({ bookings });
}

export async function POST(req: NextRequest) {
  const guard = await requireWriteAuth();
  if (!guard.ok) return guard.response;
  const bookerId = guard.user.userId;

  const json = await readJson(req);
  if (!json.ok) return json.response;
  const parsed = bookingSchema.safeParse(json.body);
  if (!parsed.success) return validationError(parsed.error);
  const { resourceId, startTime, endTime, purpose, onBehalfOfDepartment } = parsed.data;

  // Only a Department Head books for a department, and only their own.
  let onBehalfOfDeptId: number | undefined;
  if (onBehalfOfDepartment) {
    if (guard.user.role !== "DEPARTMENT_HEAD" || !guard.user.departmentId) {
      return NextResponse.json(
        { error: "forbidden", message: "Only a Department Head with a department can book on its behalf" },
        { status: 403 }
      );
    }
    onBehalfOfDeptId = guard.user.departmentId;
  }

  try {
    const booking = await createBooking(resourceId, bookerId, startTime, endTime, purpose, (b) => ({
      action: "booking_confirmed",
      actorId: bookerId,
      resourceType: "ResourceBooking",
      resourceId: b.id,
    }), onBehalfOfDeptId);
    return NextResponse.json({ booking }, { status: 201 });
  } catch (e) {
    // createBooking throws { status, body } for expected failures
    // (409 overlap / unavailable, 404 unknown resource, 400 not bookable or bad times)
    if (isHttpError(e)) return NextResponse.json(e.body, { status: e.status });
    console.error(e);
    return NextResponse.json({ error: "server_error", message: "Something went wrong creating the booking" }, { status: 500 });
  }
}