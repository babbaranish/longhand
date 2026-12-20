import { withUser } from "@/server/http";
import { listDriveFiles } from "@/server/services/drive";

export const GET = withUser(({ userId }) => listDriveFiles(userId));
