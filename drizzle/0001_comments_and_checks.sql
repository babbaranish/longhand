-- Allowed values. Keep these in step with the lists in src/lib/types.ts.
ALTER TABLE "projects" ADD CONSTRAINT "projects_type_check" CHECK ("type" IN ('novel', 'novella', 'short_story', 'poetry', 'screenplay', 'essay'));--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_status_check" CHECK ("status" IN ('idea', 'outlining', 'drafting', 'editing', 'completed'));--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_cloth_check" CHECK ("cloth" IN ('bottle', 'oxblood', 'navy', 'ochre', 'plum', 'slate'));--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_target_words_check" CHECK ("target_words" > 0);--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_word_count_check" CHECK ("word_count" >= 0);--> statement-breakpoint
ALTER TABLE "nodes" ADD CONSTRAINT "nodes_section_check" CHECK ("section" IN ('front', 'body', 'back'));--> statement-breakpoint
ALTER TABLE "nodes" ADD CONSTRAINT "nodes_kind_check" CHECK ("kind" IN ('part', 'chapter', 'scene', 'page'));--> statement-breakpoint
ALTER TABLE "nodes" ADD CONSTRAINT "nodes_position_check" CHECK ("position" >= 0);--> statement-breakpoint
ALTER TABLE "nodes" ADD CONSTRAINT "nodes_word_count_check" CHECK ("word_count" >= 0);--> statement-breakpoint
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_kind_check" CHECK ("kind" IN ('auto', 'named', 'before_restore', 'before_replace'));--> statement-breakpoint
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_word_count_check" CHECK ("word_count" >= 0);--> statement-breakpoint
ALTER TABLE "entries" ADD CONSTRAINT "entries_kind_check" CHECK ("kind" IN ('character', 'note'));--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_mime_check" CHECK ("mime" IN ('image/webp'));--> statement-breakpoint

COMMENT ON TABLE "projects" IS 'One row per book or other piece of writing.';--> statement-breakpoint
COMMENT ON COLUMN "projects"."id" IS 'Project id.';--> statement-breakpoint
COMMENT ON COLUMN "projects"."user_id" IS 'Owner of the project.';--> statement-breakpoint
COMMENT ON COLUMN "projects"."title" IS 'Title of the work.';--> statement-breakpoint
COMMENT ON COLUMN "projects"."subtitle" IS 'Subtitle. Empty when there is none.';--> statement-breakpoint
COMMENT ON COLUMN "projects"."description" IS 'Short private description. Empty when not written.';--> statement-breakpoint
COMMENT ON COLUMN "projects"."synopsis" IS 'Synopsis of the story. Empty when not written.';--> statement-breakpoint
COMMENT ON COLUMN "projects"."type" IS 'Kind of work: novel, novella, short_story, poetry, screenplay or essay.';--> statement-breakpoint
COMMENT ON COLUMN "projects"."genre" IS 'Genre in the writer''s own words. Empty when not set.';--> statement-breakpoint
COMMENT ON COLUMN "projects"."status" IS 'Stage of the work: idea, outlining, drafting, editing or completed.';--> statement-breakpoint
COMMENT ON COLUMN "projects"."cloth" IS 'Spine colour on the shelf: bottle, oxblood, navy, ochre, plum or slate.';--> statement-breakpoint
COMMENT ON COLUMN "projects"."target_words" IS 'Word count the writer is aiming for. NULL when there is no target.';--> statement-breakpoint
COMMENT ON COLUMN "projects"."word_count" IS 'Stored total of words in the project, updated with each save.';--> statement-breakpoint
COMMENT ON COLUMN "projects"."cover_asset_id" IS 'Cover image. NULL when there is no cover, or its image was removed.';--> statement-breakpoint
COMMENT ON COLUMN "projects"."front_matter" IS 'JSON with optional author, copyright, dedication and acknowledgements text.';--> statement-breakpoint
COMMENT ON COLUMN "projects"."last_opened_at" IS 'When the project was last opened. NULL when it has never been opened.';--> statement-breakpoint
COMMENT ON COLUMN "projects"."archived_at" IS 'When the project was archived. NULL when it is not archived.';--> statement-breakpoint
COMMENT ON COLUMN "projects"."deleted_at" IS 'When the project was moved to deleted items. NULL when it is not deleted.';--> statement-breakpoint
COMMENT ON COLUMN "projects"."created_at" IS 'When the project was created.';--> statement-breakpoint
COMMENT ON COLUMN "projects"."updated_at" IS 'When the project was last changed.';--> statement-breakpoint

COMMENT ON TABLE "nodes" IS 'The outline of a project: parts, chapters, scenes, and front and back matter pages.';--> statement-breakpoint
COMMENT ON COLUMN "nodes"."id" IS 'Node id. Also the id of its row in documents.';--> statement-breakpoint
COMMENT ON COLUMN "nodes"."project_id" IS 'Project this node belongs to.';--> statement-breakpoint
COMMENT ON COLUMN "nodes"."parent_id" IS 'Part or chapter that contains this node. NULL when it sits at the top level of its section.';--> statement-breakpoint
COMMENT ON COLUMN "nodes"."section" IS 'Where in the book it belongs: front, body or back.';--> statement-breakpoint
COMMENT ON COLUMN "nodes"."kind" IS 'part, chapter, scene, or page for a front or back matter page. Parts hold no text.';--> statement-breakpoint
COMMENT ON COLUMN "nodes"."title" IS 'Title of the node. Empty when untitled.';--> statement-breakpoint
COMMENT ON COLUMN "nodes"."description" IS 'Private note on what happens here. Empty when not written.';--> statement-breakpoint
COMMENT ON COLUMN "nodes"."position" IS 'Order among nodes with the same parent and section, starting at 0.';--> statement-breakpoint
COMMENT ON COLUMN "nodes"."word_count" IS 'Stored count of words in this node''s own text, updated with each save.';--> statement-breakpoint
COMMENT ON COLUMN "nodes"."deleted_at" IS 'When the node was moved to deleted items. NULL when it is not deleted.';--> statement-breakpoint
COMMENT ON COLUMN "nodes"."created_at" IS 'When the node was created.';--> statement-breakpoint
COMMENT ON COLUMN "nodes"."updated_at" IS 'When the node was last changed.';--> statement-breakpoint

COMMENT ON TABLE "documents" IS 'The current text of a chapter, scene or page.';--> statement-breakpoint
COMMENT ON COLUMN "documents"."node_id" IS 'Node this text belongs to.';--> statement-breakpoint
COMMENT ON COLUMN "documents"."state" IS 'The text as a full Yjs document state in binary form. This is the master copy.';--> statement-breakpoint
COMMENT ON COLUMN "documents"."plain_text" IS 'The same text without formatting, rebuilt from state with each save. Used for search.';--> statement-breakpoint
COMMENT ON COLUMN "documents"."revision" IS 'Goes up by one with each stored change.';--> statement-breakpoint
COMMENT ON COLUMN "documents"."updated_at" IS 'When the text was last stored.';--> statement-breakpoint

COMMENT ON TABLE "document_versions" IS 'Saved earlier copies of a text, used to look back and to restore.';--> statement-breakpoint
COMMENT ON COLUMN "document_versions"."id" IS 'Version id.';--> statement-breakpoint
COMMENT ON COLUMN "document_versions"."node_id" IS 'Node whose text was saved.';--> statement-breakpoint
COMMENT ON COLUMN "document_versions"."kind" IS 'Why it was saved: auto, named by the writer, before_restore or before_replace.';--> statement-breakpoint
COMMENT ON COLUMN "document_versions"."name" IS 'Name of the version. NULL when it was saved without a name.';--> statement-breakpoint
COMMENT ON COLUMN "document_versions"."state" IS 'The text at that moment, as a full Yjs document state in binary form.';--> statement-breakpoint
COMMENT ON COLUMN "document_versions"."word_count" IS 'Words in this version.';--> statement-breakpoint
COMMENT ON COLUMN "document_versions"."created_at" IS 'When the version was saved.';--> statement-breakpoint

COMMENT ON TABLE "entries" IS 'Characters and notes.';--> statement-breakpoint
COMMENT ON COLUMN "entries"."id" IS 'Entry id.';--> statement-breakpoint
COMMENT ON COLUMN "entries"."user_id" IS 'Owner of the entry.';--> statement-breakpoint
COMMENT ON COLUMN "entries"."project_id" IS 'Project the entry belongs to. NULL when it belongs to no single project.';--> statement-breakpoint
COMMENT ON COLUMN "entries"."kind" IS 'character or note.';--> statement-breakpoint
COMMENT ON COLUMN "entries"."title" IS 'Character name or note title. Empty when not written.';--> statement-breakpoint
COMMENT ON COLUMN "entries"."body" IS 'Free text of the entry. Empty when not written.';--> statement-breakpoint
COMMENT ON COLUMN "entries"."data" IS 'JSON with optional character fields such as age, role, motivation and portraitAssetId. Empty object for notes.';--> statement-breakpoint
COMMENT ON COLUMN "entries"."tags" IS 'Tags chosen by the writer. Empty list when there are none.';--> statement-breakpoint
COMMENT ON COLUMN "entries"."pinned" IS 'True when the entry is kept at the top of its list.';--> statement-breakpoint
COMMENT ON COLUMN "entries"."deleted_at" IS 'When the entry was deleted. NULL when it is not deleted.';--> statement-breakpoint
COMMENT ON COLUMN "entries"."created_at" IS 'When the entry was created.';--> statement-breakpoint
COMMENT ON COLUMN "entries"."updated_at" IS 'When the entry was last changed.';--> statement-breakpoint

COMMENT ON TABLE "links" IS 'Connects a character or note to the chapters and scenes it concerns.';--> statement-breakpoint
COMMENT ON COLUMN "links"."id" IS 'Link id.';--> statement-breakpoint
COMMENT ON COLUMN "links"."entry_id" IS 'The character or note.';--> statement-breakpoint
COMMENT ON COLUMN "links"."node_id" IS 'The part, chapter, scene or page it is linked to.';--> statement-breakpoint
COMMENT ON COLUMN "links"."created_at" IS 'When the link was made.';--> statement-breakpoint

COMMENT ON TABLE "assets" IS 'Images. The row describes the image, the file itself is in DATA_DIR.';--> statement-breakpoint
COMMENT ON COLUMN "assets"."id" IS 'Image id.';--> statement-breakpoint
COMMENT ON COLUMN "assets"."user_id" IS 'Owner of the image.';--> statement-breakpoint
COMMENT ON COLUMN "assets"."project_id" IS 'Project the image was added to. NULL when it belongs to no project, or the project was removed.';--> statement-breakpoint
COMMENT ON COLUMN "assets"."mime" IS 'File type. Always image/webp, because every image is converted when it is added.';--> statement-breakpoint
COMMENT ON COLUMN "assets"."bytes" IS 'Size of the stored file in bytes.';--> statement-breakpoint
COMMENT ON COLUMN "assets"."width" IS 'Width in pixels.';--> statement-breakpoint
COMMENT ON COLUMN "assets"."height" IS 'Height in pixels.';--> statement-breakpoint
COMMENT ON COLUMN "assets"."created_at" IS 'When the image was added.';--> statement-breakpoint

COMMENT ON TABLE "writing_days" IS 'Words written per project and day, used for goals and streaks.';--> statement-breakpoint
COMMENT ON COLUMN "writing_days"."user_id" IS 'The writer.';--> statement-breakpoint
COMMENT ON COLUMN "writing_days"."project_id" IS 'Project that was worked on.';--> statement-breakpoint
COMMENT ON COLUMN "writing_days"."day" IS 'Calendar day in the writer''s own time zone.';--> statement-breakpoint
COMMENT ON COLUMN "writing_days"."words_added" IS 'Words added that day.';--> statement-breakpoint
COMMENT ON COLUMN "writing_days"."words_removed" IS 'Words removed that day, as a positive number.';--> statement-breakpoint

COMMENT ON TABLE "preferences" IS 'Editor and app settings, one row per user.';--> statement-breakpoint
COMMENT ON COLUMN "preferences"."user_id" IS 'User these settings belong to.';--> statement-breakpoint
COMMENT ON COLUMN "preferences"."data" IS 'JSON with only the settings the user changed. Anything missing uses the default.';--> statement-breakpoint
COMMENT ON COLUMN "preferences"."updated_at" IS 'When the settings were last changed.';--> statement-breakpoint

COMMENT ON TABLE "recovery_codes" IS 'One-time codes for signing in when no passkey is available.';--> statement-breakpoint
COMMENT ON COLUMN "recovery_codes"."id" IS 'Recovery code id.';--> statement-breakpoint
COMMENT ON COLUMN "recovery_codes"."user_id" IS 'User who can sign in with the code.';--> statement-breakpoint
COMMENT ON COLUMN "recovery_codes"."code_hash" IS 'Hash of the code. The code itself is never stored.';--> statement-breakpoint
COMMENT ON COLUMN "recovery_codes"."used_at" IS 'When the code was used. NULL when it can still be used.';--> statement-breakpoint
COMMENT ON COLUMN "recovery_codes"."created_at" IS 'When the code was created.';--> statement-breakpoint

COMMENT ON TABLE "user" IS 'The account. Managed by Better Auth.';--> statement-breakpoint
COMMENT ON COLUMN "user"."id" IS 'User id.';--> statement-breakpoint
COMMENT ON COLUMN "user"."name" IS 'Display name.';--> statement-breakpoint
COMMENT ON COLUMN "user"."email" IS 'Email address, required and kept unique by Better Auth.';--> statement-breakpoint
COMMENT ON COLUMN "user"."email_verified" IS 'True when the email address has been confirmed.';--> statement-breakpoint
COMMENT ON COLUMN "user"."image" IS 'Address of a profile picture. NULL when there is none.';--> statement-breakpoint
COMMENT ON COLUMN "user"."created_at" IS 'When the account was created.';--> statement-breakpoint
COMMENT ON COLUMN "user"."updated_at" IS 'When the account was last changed.';--> statement-breakpoint

COMMENT ON TABLE "session" IS 'Signed-in browsers. Managed by Better Auth.';--> statement-breakpoint
COMMENT ON COLUMN "session"."id" IS 'Session id.';--> statement-breakpoint
COMMENT ON COLUMN "session"."token" IS 'Secret that identifies the signed-in browser.';--> statement-breakpoint
COMMENT ON COLUMN "session"."user_id" IS 'User who is signed in.';--> statement-breakpoint
COMMENT ON COLUMN "session"."expires_at" IS 'When the session stops working.';--> statement-breakpoint
COMMENT ON COLUMN "session"."ip_address" IS 'Network address at sign-in. NULL when it was not recorded.';--> statement-breakpoint
COMMENT ON COLUMN "session"."user_agent" IS 'Browser description at sign-in. NULL when it was not recorded.';--> statement-breakpoint
COMMENT ON COLUMN "session"."created_at" IS 'When the session started.';--> statement-breakpoint
COMMENT ON COLUMN "session"."updated_at" IS 'When the session was last renewed or changed.';--> statement-breakpoint

COMMENT ON TABLE "account" IS 'Sign-in methods linked to a user. Managed by Better Auth. Passkeys are in their own table.';--> statement-breakpoint
COMMENT ON COLUMN "account"."id" IS 'Row id.';--> statement-breakpoint
COMMENT ON COLUMN "account"."account_id" IS 'User id at the sign-in provider.';--> statement-breakpoint
COMMENT ON COLUMN "account"."provider_id" IS 'Name of the sign-in provider.';--> statement-breakpoint
COMMENT ON COLUMN "account"."user_id" IS 'User this sign-in method belongs to.';--> statement-breakpoint
COMMENT ON COLUMN "account"."access_token" IS 'Access token from the provider. NULL when the provider gives none.';--> statement-breakpoint
COMMENT ON COLUMN "account"."refresh_token" IS 'Refresh token from the provider. NULL when the provider gives none.';--> statement-breakpoint
COMMENT ON COLUMN "account"."id_token" IS 'Identity token from the provider. NULL when the provider gives none.';--> statement-breakpoint
COMMENT ON COLUMN "account"."access_token_expires_at" IS 'When the access token expires. NULL when there is none or it does not expire.';--> statement-breakpoint
COMMENT ON COLUMN "account"."refresh_token_expires_at" IS 'When the refresh token expires. NULL when there is none or it does not expire.';--> statement-breakpoint
COMMENT ON COLUMN "account"."scope" IS 'Permissions given by the provider. NULL when not used.';--> statement-breakpoint
COMMENT ON COLUMN "account"."password" IS 'Password hash. NULL when the user has no password.';--> statement-breakpoint
COMMENT ON COLUMN "account"."created_at" IS 'When the sign-in method was added.';--> statement-breakpoint
COMMENT ON COLUMN "account"."updated_at" IS 'When the sign-in method was last changed.';--> statement-breakpoint

COMMENT ON TABLE "verification" IS 'Short-lived values used while signing in or confirming something. Managed by Better Auth.';--> statement-breakpoint
COMMENT ON COLUMN "verification"."id" IS 'Row id.';--> statement-breakpoint
COMMENT ON COLUMN "verification"."identifier" IS 'What is being confirmed.';--> statement-breakpoint
COMMENT ON COLUMN "verification"."value" IS 'The value to check against.';--> statement-breakpoint
COMMENT ON COLUMN "verification"."expires_at" IS 'When the value stops working.';--> statement-breakpoint
COMMENT ON COLUMN "verification"."created_at" IS 'When the value was created.';--> statement-breakpoint
COMMENT ON COLUMN "verification"."updated_at" IS 'When the value was last changed.';--> statement-breakpoint

COMMENT ON TABLE "passkey" IS 'Passkeys that can sign in. Managed by the Better Auth passkey plugin.';--> statement-breakpoint
COMMENT ON COLUMN "passkey"."id" IS 'Row id.';--> statement-breakpoint
COMMENT ON COLUMN "passkey"."name" IS 'Name of the passkey. NULL when it was not named.';--> statement-breakpoint
COMMENT ON COLUMN "passkey"."public_key" IS 'Public half of the key. The private half never leaves the device or its password manager.';--> statement-breakpoint
COMMENT ON COLUMN "passkey"."user_id" IS 'User the passkey signs in.';--> statement-breakpoint
COMMENT ON COLUMN "passkey"."credential_id" IS 'Id the device gave this passkey.';--> statement-breakpoint
COMMENT ON COLUMN "passkey"."counter" IS 'Use counter reported by the device, for spotting copied keys. Stays 0 on devices that do not count.';--> statement-breakpoint
COMMENT ON COLUMN "passkey"."device_type" IS 'Whether the passkey lives on one device or can be synced to several.';--> statement-breakpoint
COMMENT ON COLUMN "passkey"."backed_up" IS 'True when the device says the passkey is synced or backed up.';--> statement-breakpoint
COMMENT ON COLUMN "passkey"."transports" IS 'Ways to reach the device, separated by commas, such as internal or usb. NULL when not reported.';--> statement-breakpoint
COMMENT ON COLUMN "passkey"."aaguid" IS 'Id of the device model or password manager. NULL when not reported.';--> statement-breakpoint
COMMENT ON COLUMN "passkey"."created_at" IS 'When the passkey was added. NULL when the time was not recorded.';--> statement-breakpoint

COMMENT ON TABLE "rate_limit" IS 'Counts requests to slow down repeated sign-in attempts. Managed by Better Auth.';--> statement-breakpoint
COMMENT ON COLUMN "rate_limit"."id" IS 'Row id.';--> statement-breakpoint
COMMENT ON COLUMN "rate_limit"."key" IS 'Who and what is being counted, such as an address and a route.';--> statement-breakpoint
COMMENT ON COLUMN "rate_limit"."count" IS 'Requests counted in the current time window.';--> statement-breakpoint
COMMENT ON COLUMN "rate_limit"."last_request" IS 'Time of the last counted request, in milliseconds since 1970.';
