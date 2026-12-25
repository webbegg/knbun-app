ALTER TABLE `board_cards` ADD `search_text` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `board_cards` ADD `ref_kind` text;--> statement-breakpoint
ALTER TABLE `board_cards` ADD `ref_id` text;--> statement-breakpoint
CREATE INDEX `board_cards_workspace_ref_idx` ON `board_cards` (`workspace_id`,`ref_kind`,`ref_id`);--> statement-breakpoint
-- Backfill: search_text = plainTextOf(card), as BoardRepository.commit writes it from now on.
UPDATE `board_cards` SET `search_text` = coalesce(json_extract(`content`, '$.text'), '') WHERE `type` = 'note';--> statement-breakpoint
UPDATE `board_cards` SET `search_text` = coalesce(json_extract(`content`, '$.title'), '') WHERE `type` IN ('board', 'column');--> statement-breakpoint
UPDATE `board_cards` SET `search_text` = coalesce(json_extract(`content`, '$.label'), '') WHERE `type` = 'line';--> statement-breakpoint
-- A todo: the title, then the non-empty item texts in array order, one per line (no compound
-- subquery feeds group_concat, so its input order is json_each's).
UPDATE `board_cards` SET `search_text` = (
	SELECT CASE
		WHEN `title` = '' THEN coalesce(`items`, '')
		WHEN `items` IS NULL THEN `title`
		ELSE `title` || char(10) || `items`
	END FROM (
		SELECT coalesce(json_extract(`board_cards`.`content`, '$.title'), '') AS `title`,
			(SELECT group_concat(json_extract(`value`, '$.text'), char(10)) FROM json_each(`board_cards`.`content`, '$.items')
				WHERE coalesce(json_extract(`value`, '$.text'), '') <> '') AS `items`
	)
) WHERE `type` = 'todo';
