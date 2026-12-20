import { attachment } from "@/app/api/projects/[id]/export/filename";
import { noStore, parse, withUser } from "@/server/http";
import { driveFileId, importDriveFile } from "@/server/services/drive";

export const POST = withUser<{ id: string }>(async ({ userId, params }) => {
  const file = await importDriveFile(userId, parse(driveFileId, params.id));
  if ("importId" in file) return file;
  // Never shown by the browser itself: the import dialog reads it.
  return new Response(file.bytes, {
    headers: {
      ...noStore,
      "Content-Type": "application/octet-stream",
      "Content-Disposition": attachment(file.name, file.extension),
    },
  });
});
