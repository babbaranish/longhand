import { withUser } from "@/server/http";
import { checkDrive } from "@/server/services/drive";

export const POST = withUser(({ userId }) => checkDrive(userId));
