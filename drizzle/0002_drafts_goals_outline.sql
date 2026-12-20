-- Drafts for chapters, goals, outline details, and copies in Google Drive. Nothing that is stored is removed.
CREATE TABLE "drive_folders" (
	"user_id" text PRIMARY KEY NOT NULL,
	"folder_id" text NOT NULL,
	"script_url" text,
	"secret" text NOT NULL,
	"checked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "goals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"project_id" uuid,
	"node_id" uuid,
	"kind" text NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"target_words" integer,
	"due_on" date,
	"paused_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "transfers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"project_id" uuid,
	"kind" text NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"file_name" text NOT NULL,
	"drive_file_id" text,
	"bytes_total" integer,
	"bytes_done" integer DEFAULT 0 NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "drive_folders" ADD CONSTRAINT "drive_folders_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goals" ADD CONSTRAINT "goals_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goals" ADD CONSTRAINT "goals_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goals" ADD CONSTRAINT "goals_node_id_nodes_id_fk" FOREIGN KEY ("node_id") REFERENCES "public"."nodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "goals_user_idx" ON "goals" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "goals_project_idx" ON "goals" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "goals_node_idx" ON "goals" USING btree ("node_id");--> statement-breakpoint
CREATE UNIQUE INDEX "goals_book_unique" ON "goals" USING btree ("project_id") WHERE "goals"."kind" = 'book' and "goals"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "transfers_user_created_idx" ON "transfers" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "transfers_project_idx" ON "transfers" USING btree ("project_id");--> statement-breakpoint

-- Every text becomes the first draft of its chapter and keeps the id it had, so versions and the copies in browsers still fit.
INSERT INTO "documents" ("node_id", "state") SELECT "id", '\x0000'::bytea FROM "nodes" WHERE "kind" IN ('chapter', 'scene', 'page') ON CONFLICT DO NOTHING;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "id" uuid;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "name" text DEFAULT 'First draft' NOT NULL;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "is_primary" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "word_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "created_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
UPDATE "documents" SET "id" = "documents"."node_id", "is_primary" = true, "word_count" = "nodes"."word_count", "created_at" = "nodes"."created_at" FROM "nodes" WHERE "nodes"."id" = "documents"."node_id";--> statement-breakpoint
ALTER TABLE "document_versions" DROP CONSTRAINT "document_versions_node_id_nodes_id_fk";--> statement-breakpoint
ALTER TABLE "documents" DROP CONSTRAINT "documents_pkey";--> statement-breakpoint
ALTER TABLE "documents" ALTER COLUMN "id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "documents" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_pkey" PRIMARY KEY ("id");--> statement-breakpoint
CREATE INDEX "documents_node_idx" ON "documents" USING btree ("node_id");--> statement-breakpoint
CREATE UNIQUE INDEX "documents_primary_unique" ON "documents" USING btree ("node_id") WHERE "documents"."is_primary";--> statement-breakpoint
ALTER TABLE "document_versions" RENAME COLUMN "node_id" TO "document_id";--> statement-breakpoint
ALTER INDEX "versions_node_created_idx" RENAME TO "versions_document_created_idx";--> statement-breakpoint
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "nodes" ADD COLUMN "notes" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "nodes" ADD COLUMN "status" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "source_id" uuid;--> statement-breakpoint

-- A book with a word target already has a goal. Its number stays on the book.
INSERT INTO "goals" ("user_id", "project_id", "kind", "created_at") SELECT "user_id", "id", 'book', "created_at" FROM "projects" WHERE "target_words" IS NOT NULL;--> statement-breakpoint

-- Allowed values. Keep these in step with the lists in src/lib/types.ts.
ALTER TABLE "nodes" DROP CONSTRAINT "nodes_kind_check";--> statement-breakpoint
ALTER TABLE "nodes" ADD CONSTRAINT "nodes_kind_check" CHECK ("kind" IN ('act', 'part', 'chapter', 'scene', 'page', 'plot'));--> statement-breakpoint
ALTER TABLE "nodes" ADD CONSTRAINT "nodes_status_check" CHECK ("status" IN ('planned', 'drafting', 'revising', 'done'));--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_word_count_check" CHECK ("word_count" >= 0);--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_primary_kept_check" CHECK (NOT ("is_primary" AND "deleted_at" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "goals" ADD CONSTRAINT "goals_kind_check" CHECK ("kind" IN ('daily', 'weekly', 'monthly', 'chapter', 'book', 'milestone'));--> statement-breakpoint
ALTER TABLE "goals" ADD CONSTRAINT "goals_target_words_check" CHECK ("target_words" > 0);--> statement-breakpoint
ALTER TABLE "goals" ADD CONSTRAINT "goals_chapter_check" CHECK (("kind" = 'chapter') = ("node_id" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "goals" ADD CONSTRAINT "goals_project_check" CHECK ("kind" NOT IN ('daily', 'chapter', 'book') OR "project_id" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_kind_check" CHECK ("kind" IN ('backup', 'export'));--> statement-breakpoint
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_status_check" CHECK ("status" IN ('running', 'done', 'failed'));--> statement-breakpoint

COMMENT ON TABLE "documents" IS 'The drafts of a chapter, scene or page, each with its own text.';--> statement-breakpoint
COMMENT ON COLUMN "documents"."id" IS 'Draft id. The first draft has the id of its node.';--> statement-breakpoint
COMMENT ON COLUMN "documents"."node_id" IS 'Chapter, scene or page this draft belongs to.';--> statement-breakpoint
COMMENT ON COLUMN "documents"."name" IS 'Name the writer gave the draft.';--> statement-breakpoint
COMMENT ON COLUMN "documents"."is_primary" IS 'True for the one draft that counts for the book, search and exports. Every node with text has exactly one.';--> statement-breakpoint
COMMENT ON COLUMN "documents"."word_count" IS 'Stored count of words in this draft, updated with each save.';--> statement-breakpoint
COMMENT ON COLUMN "documents"."deleted_at" IS 'When the draft was deleted. NULL when it is not deleted. Never set on the primary draft.';--> statement-breakpoint
COMMENT ON COLUMN "documents"."created_at" IS 'When the draft was created.';--> statement-breakpoint
COMMENT ON COLUMN "document_versions"."document_id" IS 'Draft whose text was saved.';--> statement-breakpoint
COMMENT ON TABLE "nodes" IS 'The outline of a project: acts, parts, chapters, scenes, plot points, and front and back matter pages.';--> statement-breakpoint
COMMENT ON COLUMN "nodes"."id" IS 'Node id. Also the id of its first draft in documents.';--> statement-breakpoint
COMMENT ON COLUMN "nodes"."parent_id" IS 'Act, part or chapter that contains this node. NULL when it sits at the top level of its section.';--> statement-breakpoint
COMMENT ON COLUMN "nodes"."kind" IS 'act, part, chapter, scene, page for a front or back matter page, or plot for a plot point that is only in the outline. Acts, parts and plot points hold no text.';--> statement-breakpoint
COMMENT ON COLUMN "nodes"."description" IS 'Summary of what happens here, shown in the outline. Empty when not written.';--> statement-breakpoint
COMMENT ON COLUMN "nodes"."notes" IS 'Planning notes, shown in the outline. Empty when not written.';--> statement-breakpoint
COMMENT ON COLUMN "nodes"."word_count" IS 'Stored count of words in the node''s primary draft, updated with each save.';--> statement-breakpoint
COMMENT ON COLUMN "nodes"."status" IS 'Writing status: planned, drafting, revising or done. NULL when the writer has not set one.';--> statement-breakpoint
COMMENT ON COLUMN "projects"."source_id" IS 'Id the book had in the Longhand file it was imported from. NULL when it was not imported.';--> statement-breakpoint
COMMENT ON COLUMN "entries"."data" IS 'JSON with optional character fields such as age, role, motivation, relationships and portraitAssetId. Notes use only category.';--> statement-breakpoint
COMMENT ON TABLE "goals" IS 'Writing goals. The daily goal for all books together is in preferences instead.';--> statement-breakpoint
COMMENT ON COLUMN "goals"."id" IS 'Goal id.';--> statement-breakpoint
COMMENT ON COLUMN "goals"."user_id" IS 'Owner of the goal.';--> statement-breakpoint
COMMENT ON COLUMN "goals"."project_id" IS 'Book the goal is for. NULL when it counts every book.';--> statement-breakpoint
COMMENT ON COLUMN "goals"."node_id" IS 'Chapter to finish. NULL for every other kind of goal.';--> statement-breakpoint
COMMENT ON COLUMN "goals"."kind" IS 'daily, weekly, monthly, chapter, book or milestone.';--> statement-breakpoint
COMMENT ON COLUMN "goals"."title" IS 'Name of the goal. Empty when the writer gave none.';--> statement-breakpoint
COMMENT ON COLUMN "goals"."target_words" IS 'Words to reach. NULL for goals without a number of words, and always NULL for book goals, whose target is projects.target_words.';--> statement-breakpoint
COMMENT ON COLUMN "goals"."due_on" IS 'Date to finish by. NULL when there is none.';--> statement-breakpoint
COMMENT ON COLUMN "goals"."paused_at" IS 'When the goal was paused. NULL when it is not paused.';--> statement-breakpoint
COMMENT ON COLUMN "goals"."completed_at" IS 'When the writer marked the goal as completed. NULL when it is not marked.';--> statement-breakpoint
COMMENT ON COLUMN "goals"."deleted_at" IS 'When the goal was deleted. NULL when it is not deleted.';--> statement-breakpoint
COMMENT ON COLUMN "goals"."created_at" IS 'When the goal was created.';--> statement-breakpoint
COMMENT ON COLUMN "goals"."updated_at" IS 'When the goal was last changed.';--> statement-breakpoint
COMMENT ON TABLE "drive_folders" IS 'The Google Drive folder each writer saves copies to.';--> statement-breakpoint
COMMENT ON COLUMN "drive_folders"."user_id" IS 'Owner of the setting.';--> statement-breakpoint
COMMENT ON COLUMN "drive_folders"."folder_id" IS 'Id from the folder link in Google Drive.';--> statement-breakpoint
COMMENT ON COLUMN "drive_folders"."script_url" IS 'Web address of the writer''s own Google Apps Script that saves into the folder. NULL until it is set up.';--> statement-breakpoint
COMMENT ON COLUMN "drive_folders"."secret" IS 'Password between Longhand and the script, encrypted with a key made from AUTH_SECRET.';--> statement-breakpoint
COMMENT ON COLUMN "drive_folders"."checked_at" IS 'When the script last answered correctly. NULL when it never has.';--> statement-breakpoint
COMMENT ON COLUMN "drive_folders"."created_at" IS 'When the folder was added.';--> statement-breakpoint
COMMENT ON TABLE "transfers" IS 'Copies sent to Google Drive, for showing progress and the last backup.';--> statement-breakpoint
COMMENT ON COLUMN "transfers"."id" IS 'Transfer id.';--> statement-breakpoint
COMMENT ON COLUMN "transfers"."user_id" IS 'Owner of the transfer.';--> statement-breakpoint
COMMENT ON COLUMN "transfers"."project_id" IS 'Book that was sent. NULL for the whole library, or when the book is gone.';--> statement-breakpoint
COMMENT ON COLUMN "transfers"."kind" IS 'backup for a Longhand file, export for a Word, PDF or text file.';--> statement-breakpoint
COMMENT ON COLUMN "transfers"."status" IS 'running, done or failed.';--> statement-breakpoint
COMMENT ON COLUMN "transfers"."file_name" IS 'Name of the file in Google Drive.';--> statement-breakpoint
COMMENT ON COLUMN "transfers"."drive_file_id" IS 'Id of the file in Google Drive. NULL until it is saved there.';--> statement-breakpoint
COMMENT ON COLUMN "transfers"."bytes_total" IS 'Size of the file. NULL until it has been built.';--> statement-breakpoint
COMMENT ON COLUMN "transfers"."bytes_done" IS 'Bytes sent so far.';--> statement-breakpoint
COMMENT ON COLUMN "transfers"."error" IS 'What went wrong, in words for the writer. NULL when nothing did.';--> statement-breakpoint
COMMENT ON COLUMN "transfers"."created_at" IS 'When it started.';--> statement-breakpoint
COMMENT ON COLUMN "transfers"."updated_at" IS 'When its progress was last stored.';--> statement-breakpoint
COMMENT ON COLUMN "transfers"."finished_at" IS 'When it ended. NULL while it is running.';
