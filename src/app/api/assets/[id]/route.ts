import { noStore, withUser } from "@/server/http";
import { readAsset } from "@/server/services/assets";

/** Served inline but locked down: no scripts, no sniffing, and no copy that would outlive signing out. */
export const GET = withUser<{ id: string }>(async ({ userId, params }) => {
  const asset = await readAsset(userId, params.id);
  return new Response(asset.bytes, {
    headers: {
      ...noStore,
      "Content-Type": asset.mime,
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": "inline",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
});
