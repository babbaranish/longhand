ALTER TABLE "drive_folders" ADD COLUMN "auto_hours" integer;--> statement-breakpoint
ALTER TABLE "drive_folders" ADD COLUMN "pending_folder_id" text;--> statement-breakpoint
ALTER TABLE "drive_folders" ADD COLUMN "pending_secret" text;--> statement-breakpoint
ALTER TABLE "transfers" ADD COLUMN "auto" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "transfers" ADD COLUMN "library_state" text;--> statement-breakpoint
ALTER TABLE "drive_folders" ADD CONSTRAINT "drive_folders_auto_hours_check" CHECK ("auto_hours" IN (6, 12, 24, 168));--> statement-breakpoint
COMMENT ON COLUMN "drive_folders"."auto_hours" IS 'Hours between automatic backups of all books: 6, 12, 24 or 168. NULL when automatic backup is off.';--> statement-breakpoint
COMMENT ON COLUMN "transfers"."auto" IS 'Whether Longhand made this backup by itself. False when the writer asked for it.';--> statement-breakpoint
COMMENT ON COLUMN "transfers"."library_state" IS 'Checksum of the state all books were in when this backup began, to see whether anything changed since. NULL for a copy of one book, and for copies made before automatic backup existed.';--> statement-breakpoint
COMMENT ON COLUMN "drive_folders"."pending_folder_id" IS 'Folder that is being set up while folder_id is still in use. NULL when nothing is being set up.';--> statement-breakpoint
COMMENT ON COLUMN "drive_folders"."pending_secret" IS 'Password in the script that is being set up, encrypted like secret. It takes the place of secret once that script has answered. NULL until the script is copied.';--> statement-breakpoint
COMMENT ON COLUMN "writing_days"."words_removed" IS 'Words taken away that day, as a positive number. It goes down again when text comes back or new words are written. The words of a day are words_added minus this, and never below 0.';