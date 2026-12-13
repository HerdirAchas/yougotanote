// Runs once a day and deletes every photo older than 7 days.
import { getStore } from "@netlify/blobs";

const KEEP_MS = 7 * 24 * 60 * 60 * 1000;

export default async () => {
  const store = getStore("photos");
  const cutoff = Date.now() - KEEP_MS;
  const { blobs } = await store.list();
  const old = blobs.map((b) => b.key).filter((k) => !(parseInt(k.split("-")[0], 36) >= cutoff));
  for (let i = 0; i < old.length; i += 50) {
    await Promise.all(old.slice(i, i + 50).map((k) => store.delete(k)));
  }
  console.log(`Photo cleanup: deleted ${old.length} of ${blobs.length}`);
};

export const config = { schedule: "@daily" };
