CREATE TABLE `idea_proposal_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`proposal_id` text NOT NULL,
	`author_kind` text NOT NULL,
	`author_id` text,
	`body` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`proposal_id`) REFERENCES `idea_proposals`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`author_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idea_proposal_messages_proposal_idx` ON `idea_proposal_messages` (`proposal_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `idea_proposals` ADD `previous` text;--> statement-breakpoint
ALTER TABLE `idea_proposals` ADD `aside` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `idea_proposals` ADD `aside_draft` text;--> statement-breakpoint
ALTER TABLE `ideas` ADD `replying_proposal_id` text REFERENCES idea_proposals(id) ON DELETE set null;