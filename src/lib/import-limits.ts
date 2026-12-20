// Shared by the browser, which checks before it sends, and the server, which decides. Keep free of server imports.
const MB = 1024 * 1024;

/** The most one PUT to /api/imports/[id] may carry. */
export const IMPORT_PART_BYTES = 8 * MB;
/** The largest .longhand file that can be saved or added. */
export const MAX_FILE_BYTES = 200 * MB;
/** The largest body of POST /api/imports/manuscript. */
export const MAX_MANUSCRIPT_BYTES = 12 * MB;
export const MAX_MANUSCRIPT_CHAPTERS = 2_000;
