CREATE TABLE `account_status` (
	`user_id` text PRIMARY KEY NOT NULL,
	`role` text DEFAULT 'user' NOT NULL,
	`locked_at` integer,
	`last_sign_in_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "account_status_role" CHECK("account_status"."role" in ('admin', 'user'))
);
--> statement-breakpoint
-- Annahme (#153): Auf einem Server, der schon Konten hat, wird das älteste Konto Admin, wie das erste
-- Konto eines neuen Servers (src/accounts/status.ts makeFirstAdmin, dieselbe Reihenfolge).
INSERT INTO `account_status` (`user_id`, `role`)
SELECT `id`, 'admin' FROM `user` ORDER BY `created_at`, `id` LIMIT 1;
--> statement-breakpoint
-- Die letzte Anmeldung, soweit sie noch eine Sitzung zeigt; Sitzungen, die schon endeten, kennt niemand mehr.
INSERT INTO `account_status` (`user_id`, `last_sign_in_at`)
SELECT `user_id`, max(`created_at`) FROM `session` WHERE true GROUP BY `user_id`
ON CONFLICT (`user_id`) DO UPDATE SET `last_sign_in_at` = excluded.`last_sign_in_at`;
