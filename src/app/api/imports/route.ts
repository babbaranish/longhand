import { z } from "zod";
import { readJson, withUser } from "@/server/http";
import { startImport } from "@/server/services/imports";

const body = z.strictObject({ bytes: z.number().int() });

/** Announces a .longhand file. Its bytes follow in parts. */
export const POST = withUser(async ({ userId, request }) => startImport(userId, (await readJson(request, body)).bytes));
