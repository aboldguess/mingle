ALTER TABLE "meetings" ADD COLUMN "venue_id" text DEFAULT 'atrium' NOT NULL;--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "interest_tags" text[] DEFAULT '{}'::text[] NOT NULL;