import { NextRequest, NextResponse } from "next/server";
import { requireWriteAuth } from "@/services/guards";
import { LIMITS, rateLimit, tooManyRequests } from "@/services/rateLimit";
import { getStore } from "@/services/storage";
import {
  MAX_UPLOAD_BYTES,
  MIME,
  detectImageType,
  fileUrl,
  newFileName,
} from "@/utils/imageUpload";

export const runtime = "nodejs";

const err = (status: number, error: string, message: string) =>
  NextResponse.json({ error, message }, { status });

const MAX_BODY_BYTES = MAX_UPLOAD_BYTES + 64 * 1024; // the photo plus multipart framing

/**
 * Reads the body but stops as soon as it passes the limit, so a client can't
 * make us hold more than that however it sends it. Content-Length is only a
 * hint (it can be missing or wrong); the bytes actually received are counted.
 */
async function readCapped(req: NextRequest, max: number): Promise<Uint8Array | null> {
  if (!req.body) return new Uint8Array();
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    body.set(c, offset);
    offset += c.byteLength;
  }
  return body;
}

// POST /api/uploads   multipart/form-data, field "file"  ->  201 { url }
// The returned url is then saved in an asset's or maintenance request's photoUrl.
export async function POST(req: NextRequest) {
  const guard = await requireWriteAuth();
  if (!guard.ok) return guard.response;

  const limited = await rateLimit(LIMITS.uploads, String(guard.user.userId));
  if (!limited.allowed) return tooManyRequests(limited, "Too many uploads. Please try again later.");

  // Cheap early refusal; the real limit is enforced while reading.
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    return err(413, "file_too_large", "Photos can be at most 5 MB");
  }

  let form: FormData;
  try {
    const body = await readCapped(req, MAX_BODY_BYTES);
    if (!body) return err(413, "file_too_large", "Photos can be at most 5 MB");
    form = await new Response(body as BodyInit, {
      headers: { "content-type": req.headers.get("content-type") ?? "" },
    }).formData();
  } catch {
    return err(400, "invalid_form", "Send the photo as multipart form data in a field named 'file'");
  }

  const file = form.get("file");
  if (!(file instanceof File)) {
    return err(400, "missing_file", "Choose a photo to upload");
  }
  if (file.size === 0) return err(400, "empty_file", "That file is empty");
  if (file.size > MAX_UPLOAD_BYTES) return err(413, "file_too_large", "Photos can be at most 5 MB");

  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = detectImageType(bytes);
  if (!type) {
    return err(415, "unsupported_type", "Only JPEG, PNG or WebP photos can be uploaded");
  }

  const name = newFileName(type);
  try {
    await getStore().put(name, bytes);
  } catch (e) {
    console.error(e);
    return err(500, "server_error", "Could not save the photo");
  }

  return NextResponse.json(
    { url: fileUrl(name), size: bytes.length, type: MIME[type] },
    { status: 201 }
  );
}
