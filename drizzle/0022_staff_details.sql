ALTER TABLE "portable_pos"."images" ADD COLUMN "member_id" uuid;--> statement-breakpoint
ALTER TABLE "portable_pos"."members" ADD COLUMN "details" jsonb;