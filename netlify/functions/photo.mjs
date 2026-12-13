// Stores and serves photos for You Got a Note.
// POST /api/photo        body = the (already shrunk) image  -> { id }
// GET  /api/photo/:id    -> the image, for 7 days after upload
// Photos older than 7 days are refused here and removed daily by photo-cleanup.mjs.
import { getStore } from "@netlify/blobs";

export const KEEP_DAYS = 7;
const KEEP_MS = KEEP_DAYS * 24 * 60 * 60 * 1000;
const MAX_BYTES = 400 * 1024; // the site shrinks photos to ~100 KB; this is a hard ceiling

const json = (o, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

// Only accept real JPEG or WebP files, judged by their first bytes, not by what the browser claims.
export function sniff(buf) {
  const u = new Uint8Array(buf.slice(0, 12));
  if (u[0] === 0xff && u[1] === 0xd8 && u[2] === 0xff) return "image/jpeg";
  const s = (a, b) => String.fromCharCode(...u.slice(a, b));
  if (s(0, 4) === "RIFF" && s(8, 12) === "WEBP") return "image/webp";
  return null;
}
// id = upload time (base 36) + "-" + 16 random characters, e.g. "mj4k2x1c-Xk3...". The time lets cleanup skip any lookups.
export const validId = (id) => typeof id === "string" && /^[0-9a-z]{6,12}-[A-Za-z0-9_-]{16}$/.test(id);
export const uploadedAt = (id) => parseInt(id.split("-")[0], 36);
export function newId(now = Date.now()) {
  const r = crypto.getRandomValues(new Uint8Array(12));
  return now.toString(36) + "-" + Buffer.from(r).toString("base64url");
}

export default async (req, context) => {
  const store = getStore("photos");

  if (req.method === "POST") {
    if (Number(req.headers.get("content-length") || 0) > MAX_BYTES) return json({ error: "too_big" }, 413);
    const buf = await req.arrayBuffer();
    if (!buf.byteLength || buf.byteLength > MAX_BYTES) return json({ error: "too_big" }, 413);
    const type = sniff(buf);
    if (!type) return json({ error: "not_an_image" }, 415);
    const id = newId();
    await store.set(id, buf, { metadata: { type } });
    return json({ id }, 201);
  }

  if (req.method === "GET") {
    const id = context.params && context.params.id;
    if (!validId(id)) return new Response("Not found", { status: 404 });
    const age = Date.now() - uploadedAt(id);
    if (!(age >= 0 && age < KEEP_MS)) {
      await store.delete(id).catch(() => {});
      return new Response("This photo has expired", { status: 404 });
    }
    const entry = await store.getWithMetadata(id, { type: "arrayBuffer" });
    if (!entry) return new Response("Not found", { status: 404 });
    // Cache only until the photo's 7 days are up, so no copy outlives the deletion.
    const left = Math.max(60, Math.floor((KEEP_MS - age) / 1000));
    return new Response(entry.data, {
      headers: {
        "Content-Type": (entry.metadata && entry.metadata.type) || "image/jpeg",
        "Cache-Control": `public, max-age=${Math.min(left, 86400)}`,
        "Netlify-CDN-Cache-Control": `public, s-maxage=${left}`,
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  return new Response("Method not allowed", { status: 405 });
};

export const config = { path: ["/api/photo", "/api/photo/:id"] };
