CREATE TABLE "event_addons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"meeting_id" uuid NOT NULL,
	"org_id" uuid NOT NULL,
	"addon" text NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	"amount_pence" integer NOT NULL,
	"currency" text DEFAULT 'gbp' NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"stripe_session_id" text,
	"purchased_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"paid_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "event_addons" ADD CONSTRAINT "event_addons_meeting_id_meetings_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."meetings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_addons" ADD CONSTRAINT "event_addons_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_addons" ADD CONSTRAINT "event_addons_purchased_by_users_id_fk" FOREIGN KEY ("purchased_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "event_addons_session_unique" ON "event_addons" USING btree ("stripe_session_id");--> statement-breakpoint
CREATE INDEX "event_addons_meeting_idx" ON "event_addons" USING btree ("meeting_id","status");--> statement-breakpoint
CREATE INDEX "event_addons_org_idx" ON "event_addons" USING btree ("org_id");