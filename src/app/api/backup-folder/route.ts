import { folderStatus, saveFolderCopy } from "@/server/folder-backup";
import { withUser } from "@/server/http";

export const GET = withUser(() => folderStatus());
export const POST = withUser(({ userId }) => saveFolderCopy(userId));
