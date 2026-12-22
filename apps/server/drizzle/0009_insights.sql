CREATE TABLE "event_activity" (
	"meeting_id" uuid NOT NULL,
	"identity" text NOT NULL,
	"seconds" integer DEFAULT 0 NOT NULL,
	"talk_seconds" integer DEFAULT 0 NOT NULL,
	"nudges_shown" integer DEFAULT 0 NOT NULL,
	"nudges_followed" integer DEFAULT 0 NOT NULL,
	"reactions" integer DEFAULT 0 NOT NULL,
	"confetti" integer DEFAULT 0 NOT NULL,
	"media_seconds" integer DEFAULT 0 NOT NULL,
	"last_seen_at" timestamp with time zone,
	CONSTRAINT "event_activity_meeting_id_identity_pk" PRIMARY KEY("meeting_id","identity")
);
--> statement-breakpoint
CREATE TABLE "event_encounters" (
	"meeting_id" uuid NOT NULL,
	"from_identity" text NOT NULL,
	"to_identity" text NOT NULL,
	"seconds" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "event_encounters_meeting_id_from_identity_to_identity_pk" PRIMARY KEY("meeting_id","from_identity","to_identity")
);
--> statement-breakpoint
CREATE TABLE "event_heat" (
	"meeting_id" uuid NOT NULL,
	"x" integer NOT NULL,
	"z" integer NOT NULL,
	"seconds" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "event_heat_meeting_id_x_z_pk" PRIMARY KEY("meeting_id","x","z")
);
--> statement-breakpoint
CREATE TABLE "event_presence" (
	"meeting_id" uuid NOT NULL,
	"slot" integer NOT NULL,
	"identity" text NOT NULL,
	CONSTRAINT "event_presence_meeting_id_slot_identity_pk" PRIMARY KEY("meeting_id","slot","identity")
);
--> statement-breakpoint
CREATE TABLE "feedback" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"meeting_id" uuid,
	"identity" text,
	"rating" integer NOT NULL,
	"comment" text DEFAULT '' NOT NULL,
	"source" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "funnel_daily" (
	"day" text NOT NULL,
	"step" text NOT NULL,
	"source" text NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "funnel_daily_day_step_source_pk" PRIMARY KEY("day","step","source")
);
--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "report_sent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "event_activity" ADD CONSTRAINT "event_activity_meeting_id_meetings_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."meetings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_encounters" ADD CONSTRAINT "event_encounters_meeting_id_meetings_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."meetings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_heat" ADD CONSTRAINT "event_heat_meeting_id_meetings_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."meetings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_presence" ADD CONSTRAINT "event_presence_meeting_id_meetings_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."meetings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_meeting_id_meetings_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."meetings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "feedback_meeting_identity_unique" ON "feedback" USING btree ("meeting_id","identity");--> statement-breakpoint
CREATE INDEX "feedback_created_idx" ON "feedback" USING btree ("created_at");