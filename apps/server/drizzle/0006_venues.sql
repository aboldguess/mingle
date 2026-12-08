CREATE TABLE "booth_assets" (
	"hash" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"mime" text NOT NULL,
	"size" integer NOT NULL,
	"data" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "exhibitors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"meeting_id" uuid NOT NULL,
	"slot" text NOT NULL,
	"name" text NOT NULL,
	"color" text DEFAULT '#5b6170' NOT NULL,
	"tagline" text DEFAULT '' NOT NULL,
	"link" text DEFAULT '' NOT NULL,
	"staff_emails" text[] DEFAULT '{}'::text[] NOT NULL,
	"tv" jsonb NOT NULL,
	"models" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "venue_id" text DEFAULT 'atrium' NOT NULL;--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "interest_tags" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "exhibitors" ADD CONSTRAINT "exhibitors_meeting_id_meetings_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."meetings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "exhibitors_meeting_slot_unique" ON "exhibitors" USING btree ("meeting_id","slot");