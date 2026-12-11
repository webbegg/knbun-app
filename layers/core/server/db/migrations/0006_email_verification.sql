CREATE TABLE `email_verifications` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`email` text NOT NULL,
	`token_hash` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`used_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `email_verifications_token_hash_unique` ON `email_verifications` (`token_hash`);--> statement-breakpoint
CREATE INDEX `email_verifications_user_idx` ON `email_verifications` (`user_id`);--> statement-breakpoint
ALTER TABLE `users` ADD `email_verified_at` integer;--> statement-breakpoint
-- People who signed up before verification existed keep working: they count as verified.
-- Except anyone a pending invite is waiting for: whoever holds that link may have made
-- the account, so they verify before they can accept.
UPDATE `users` SET `email_verified_at` = `created_at`
WHERE `kind` = 'human' AND `email` NOT IN (
  SELECT `email` FROM `workspace_invites`
  WHERE `accepted_at` IS NULL AND `revoked_at` IS NULL AND `expires_at` > unixepoch() * 1000
);