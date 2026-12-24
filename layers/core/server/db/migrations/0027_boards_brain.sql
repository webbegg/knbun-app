ALTER TABLE `board_cards` ADD `search_text` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `board_cards` ADD `ref_kind` text;--> statement-breakpoint
ALTER TABLE `board_cards` ADD `ref_id` text;--> statement-breakpoint
CREATE INDEX `board_cards_workspace_ref_idx` ON `board_cards` (`workspace_id`,`ref_kind`,`ref_id`);--> statement-breakpoint
-- Backfill: search_text = plainTextOf(card), as BoardRepository.commit writes it from now on.
UPDATE `board_cards` SET `search_text` = coalesce(json_extract(`content`, '$.text'), '') WHERE `type` = 'note';--> statement-breakpoint
UPDATE `board_cards` SET `search_text` = coalesce(json_extract(`content`, '$.title'), '') WHERE `type` IN ('board', 'column');--> statement-breakpoint
UPDATE `board_cards` SET `search_text` = coalesce(json_extract(`content`, '$.label'), '') WHERE `type` = 'line';--> statement-breakpoint
UPDATE `board_cards` SET `search_text` = coalesce((
	SELECT group_concat(`part`, char(10)) FROM (
		SELECT -1 AS `position`, json_extract(`board_cards`.`content`, '$.title') AS `part`
		UNION ALL
		SELECT CAST(`key` AS integer), json_extract(`value`, '$.text') FROM json_each(`board_cards`.`content`, '$.items')
		ORDER BY `position`
	) WHERE `part` IS NOT NULL AND `part` <> ''
), '') WHERE `type` = 'todo';
