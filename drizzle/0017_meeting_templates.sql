CREATE TABLE "meeting_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"owner_id" uuid NOT NULL,
	"title" text NOT NULL,
	"category" text DEFAULT 'internal' NOT NULL,
	"customer_id" uuid,
	"visibility" text DEFAULT 'attendees' NOT NULL,
	"department_id" uuid,
	"board_id" uuid,
	"group_id" uuid,
	"location" text,
	"agenda" text,
	"attendee_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"recurrence" text,
	"weekday" integer,
	"month_day" integer,
	"time" text DEFAULT '09:00' NOT NULL,
	"starts_on" date,
	"active" boolean DEFAULT true NOT NULL,
	"last_created_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "category" text DEFAULT 'internal' NOT NULL;--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "customer_id" uuid;--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "visibility" text DEFAULT 'attendees' NOT NULL;--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "department_id" uuid;--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "template_id" uuid;--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "occurrence_on" date;--> statement-breakpoint
ALTER TABLE "meeting_templates" ADD CONSTRAINT "meeting_templates_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_templates" ADD CONSTRAINT "meeting_templates_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_templates" ADD CONSTRAINT "meeting_templates_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_templates" ADD CONSTRAINT "meeting_templates_board_id_boards_id_fk" FOREIGN KEY ("board_id") REFERENCES "public"."boards"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_templates" ADD CONSTRAINT "meeting_templates_group_id_board_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."board_groups"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "meeting_templates_owner_idx" ON "meeting_templates" USING btree ("owner_id");--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_template_id_meeting_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."meeting_templates"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "meetings_customer_idx" ON "meetings" USING btree ("customer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "meetings_occurrence_uq" ON "meetings" USING btree ("template_id","occurrence_on");