CREATE TABLE `signature_fields` (
	`id` text PRIMARY KEY NOT NULL,
	`signer_id` text NOT NULL,
	`position` integer NOT NULL,
	`page` integer NOT NULL,
	`x` real NOT NULL,
	`y` real NOT NULL,
	`width` real NOT NULL,
	`height` real NOT NULL,
	FOREIGN KEY (`signer_id`) REFERENCES `signature_signers`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `signature_fields_signer` ON `signature_fields` (`signer_id`);--> statement-breakpoint
CREATE TABLE `signature_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`file_id` text NOT NULL,
	`created_by` text NOT NULL,
	`version` integer NOT NULL,
	`base_sha256` text NOT NULL,
	`current_sha256` text NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`result_file_id` text,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`ended_at` integer,
	FOREIGN KEY (`file_id`) REFERENCES `nodes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`result_file_id`) REFERENCES `nodes`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "signature_requests_status" CHECK("signature_requests"."status" in ('open', 'completed', 'declined', 'cancelled'))
);
--> statement-breakpoint
CREATE INDEX `signature_requests_file` ON `signature_requests` (`file_id`);--> statement-breakpoint
CREATE TABLE `signature_signers` (
	`id` text PRIMARY KEY NOT NULL,
	`request_id` text NOT NULL,
	`position` integer NOT NULL,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`token` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`signed_at` integer,
	`declined_at` integer,
	`decline_reason` text,
	FOREIGN KEY (`request_id`) REFERENCES `signature_requests`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "signature_signers_status" CHECK("signature_signers"."status" in ('pending', 'signed', 'declined'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `signature_signers_token` ON `signature_signers` (`token`);--> statement-breakpoint
CREATE INDEX `signature_signers_request` ON `signature_signers` (`request_id`);