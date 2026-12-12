DROP INDEX `labels_workspace_name_idx`;--> statement-breakpoint
ALTER TABLE `labels` ADD `name_key` text;--> statement-breakpoint
CREATE UNIQUE INDEX `labels_workspace_name_key_idx` ON `labels` (`workspace_id`,`name_key`);--> statement-breakpoint
DROP INDEX `projects_workspace_name_idx`;--> statement-breakpoint
ALTER TABLE `projects` ADD `name_key` text;--> statement-breakpoint
CREATE UNIQUE INDEX `projects_workspace_name_key_idx` ON `projects` (`workspace_id`,`name_key`);