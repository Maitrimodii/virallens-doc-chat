CREATE TYPE "public"."message_outcome" AS ENUM('answered', 'abstained', 'failed');--> statement-breakpoint
DROP INDEX "conversations_user_idx";--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "outcome" "message_outcome";--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "reason" text;--> statement-breakpoint
CREATE INDEX "conversations_user_idx" ON "conversations" USING btree ("user_id","updated_at");--> statement-breakpoint
ALTER TABLE "messages" DROP COLUMN "abstained";