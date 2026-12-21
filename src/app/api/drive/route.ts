import { noStore, readJson, withUser } from "@/server/http";
import { autoBackup, disconnectDrive, driveSettings, getDrive, saveDrive, setAutoBackup } from "@/server/services/drive";

// Built here because withUser turns null into { ok: true }.
export const GET = withUser(async ({ userId }) => Response.json(await getDrive(userId), { headers: noStore }));

export const PUT = withUser(async ({ userId, request }) => saveDrive(userId, await readJson(request, driveSettings)));

export const PATCH = withUser(async ({ userId, request }) => setAutoBackup(userId, await readJson(request, autoBackup)));

export const DELETE = withUser(({ userId }) => disconnectDrive(userId));
