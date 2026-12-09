ALTER TABLE "board_items" ADD COLUMN "approval_state" text;--> statement-breakpoint
ALTER TABLE "board_items" ADD COLUMN "approval_kind" text;--> statement-breakpoint
ALTER TABLE "board_items" ADD COLUMN "approval_target_status" text;--> statement-breakpoint
ALTER TABLE "board_items" ADD COLUMN "approval_note" text;--> statement-breakpoint
ALTER TABLE "boards" ADD COLUMN "require_approval" boolean DEFAULT false NOT NULL;