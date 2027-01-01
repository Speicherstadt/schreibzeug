CREATE TABLE `signature_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`request_id` text NOT NULL,
	`signer_id` text,
	`kind` text NOT NULL,
	`at` integer NOT NULL,
	`ip` text,
	`sha256` text,
	`by_requester` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`request_id`) REFERENCES `signature_requests`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`signer_id`) REFERENCES `signature_signers`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "signature_events_kind" CHECK("signature_events"."kind" in ('created', 'opened', 'signed', 'declined', 'cancelled'))
);
--> statement-breakpoint
CREATE INDEX `signature_events_request` ON `signature_events` (`request_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `signature_events_opened` ON `signature_events` (`signer_id`,`by_requester`) WHERE "signature_events"."kind" = 'opened';--> statement-breakpoint
ALTER TABLE `signature_requests` ADD `report_pages` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `signature_requests` ADD `report_file_id` text REFERENCES nodes(id) ON DELETE set null;
--> statement-breakpoint
-- Was die Tabellen von bisherigen Vorgängen wissen, steht auch im Protokoll: ohne IP-Adresse, und ohne
-- Prüfsumme, wo sie niemand festhielt. Wann ein Link geöffnet wurde, weiß niemand mehr.
INSERT INTO `signature_events` (`request_id`, `signer_id`, `kind`, `at`, `sha256`, `by_requester`)
SELECT `id`, NULL, 'created', `created_at`, `base_sha256`, true FROM `signature_requests` ORDER BY `created_at`;
--> statement-breakpoint
INSERT INTO `signature_events` (`request_id`, `signer_id`, `kind`, `at`)
SELECT `request_id`, `id`, `status`, coalesce(`signed_at`, `declined_at`) FROM `signature_signers`
WHERE coalesce(`signed_at`, `declined_at`) IS NOT NULL ORDER BY coalesce(`signed_at`, `declined_at`);
--> statement-breakpoint
INSERT INTO `signature_events` (`request_id`, `signer_id`, `kind`, `at`, `by_requester`)
SELECT `id`, NULL, 'cancelled', `ended_at`, true FROM `signature_requests` WHERE `status` = 'cancelled' AND `ended_at` IS NOT NULL;
