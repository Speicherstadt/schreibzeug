CREATE TABLE `signature_mails` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`sent_by` text,
	`signer_id` text,
	`language` text NOT NULL,
	`at` integer NOT NULL,
	`status` text NOT NULL,
	FOREIGN KEY (`sent_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`signer_id`) REFERENCES `signature_signers`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "signature_mails_status" CHECK("signature_mails"."status" in ('planned', 'sending', 'sent', 'failed'))
);
--> statement-breakpoint
CREATE INDEX `signature_mails_signer` ON `signature_mails` (`signer_id`);--> statement-breakpoint
CREATE INDEX `signature_mails_sender` ON `signature_mails` (`sent_by`,`at`);