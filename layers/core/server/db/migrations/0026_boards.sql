CREATE TABLE `board_applied_batches` (
	`workspace_id` text NOT NULL,
	`actor_id` text NOT NULL,
	`batch_id` text NOT NULL,
	`ops_hash` text NOT NULL,
	`result` text NOT NULL,
	`applied_at` integer NOT NULL,
	PRIMARY KEY(`workspace_id`, `actor_id`, `batch_id`),
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `board_applied_batches_applied_idx` ON `board_applied_batches` (`applied_at`);--> statement-breakpoint
CREATE TABLE `board_cards` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`project_id` text,
	`board_id` text,
	`column_id` text,
	`created_by` text,
	`type` text NOT NULL,
	`sort_key` text DEFAULT '' NOT NULL,
	`x` real NOT NULL,
	`y` real NOT NULL,
	`w` real NOT NULL,
	`h` real NOT NULL,
	`z` real NOT NULL,
	`color` text,
	`content` text NOT NULL,
	`rev` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`board_id`) REFERENCES `board_cards`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`column_id`) REFERENCES `board_cards`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `board_cards_workspace_board_idx` ON `board_cards` (`workspace_id`,`board_id`);--> statement-breakpoint
CREATE INDEX `board_cards_workspace_column_idx` ON `board_cards` (`workspace_id`,`column_id`);--> statement-breakpoint
CREATE INDEX `board_cards_workspace_project_idx` ON `board_cards` (`workspace_id`,`project_id`);--> statement-breakpoint
CREATE INDEX `board_cards_project_idx` ON `board_cards` (`project_id`);--> statement-breakpoint
CREATE INDEX `board_cards_deleted_idx` ON `board_cards` (`deleted_at`);