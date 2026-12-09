ALTER TABLE `versions` ADD `author_id` text REFERENCES user(id) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `versions` ADD `via_token` integer DEFAULT false NOT NULL;
