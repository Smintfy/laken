import { IMAGE_SOURCE_HEADER } from "@/lib/agent/config";
import { FetchImageError, fetchPublicImage } from "@/lib/agent/fetch-image";

// Fetches an image for Claude's fetch_image tool, which runs in the browser: `{ url }` in, the
// image's bytes out, or `{ error }` with a sentence Claude can act on.
export async function POST(request: Request) {
  let url: unknown;
  try {
    const body: unknown = JSON.parse(await request.text());
    url = typeof body === "object" && body !== null && "url" in body ? body.url : undefined;
  } catch {
    url = undefined;
  }
  if (typeof url !== "string") { return Response.json({ error: "Send the address of an image as { \"url\": \"...\" }." }, { status: 400 }); }

  try {
    const image = await fetchPublicImage(url);
    return new Response(new Uint8Array(image.bytes), { headers: { "content-type": image.type, "cache-control": "no-store", [IMAGE_SOURCE_HEADER]: image.url } });
  } catch (error) {
    if (error instanceof FetchImageError) { return Response.json({ error: error.message }, { status: error.status }); }
    // oxlint-disable-next-line no-console -- the server log keeps the whole error; the client gets a sentence
    console.error("[fetch-image]", error);
    return Response.json({ error: "The image could not be fetched." }, { status: 502 });
  }
}
