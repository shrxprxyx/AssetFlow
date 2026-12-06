/**
 * GET a JSON endpoint for a screen. Throws an Error whose message is fit to show
 * the person: the API's own message when it sent one, otherwise a plain sentence.
 * Without this, a 401, 429 or 500 body was treated as if it were the data.
 */
export async function fetchJson<T>(url: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url);
  } catch {
    throw new Error("Can't reach the server. Check your connection and try again.");
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(
      typeof body?.message === "string" ? body.message : `Something went wrong (${res.status}). Try again.`
    );
  }
  return body as T;
}

/**
 * The JSON body of a response from a button press, or {} when there is none
 * (a proxy's HTML error page, an empty 502). Callers then fall back to their
 * own "Failed to ..." message instead of showing "Unexpected token <".
 */
export async function jsonBody(res: Response): Promise<Record<string, any>> { // eslint-disable-line @typescript-eslint/no-explicit-any
  return (await res.json().catch(() => null)) ?? {};
}
