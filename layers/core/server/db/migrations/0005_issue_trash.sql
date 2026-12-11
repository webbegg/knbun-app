ALTER TABLE `issues` ADD `deleted_at` integer;--> statement-breakpoint
ALTER TABLE `issues` ADD `deleted_by` text REFERENCES users(id) ON DELETE set null;--> statement-breakpoint
CREATE INDEX `issues_deleted_idx` ON `issues` (`deleted_at`);--> statement-breakpoint
ALTER TABLE `teams` ADD `issue_counter` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
-- Continue each team's sequence from its highest number so far.
UPDATE `teams` SET `issue_counter` = (SELECT coalesce(max(`number`), 0) FROM `issues` WHERE `issues`.`team_id` = `teams`.`id`);