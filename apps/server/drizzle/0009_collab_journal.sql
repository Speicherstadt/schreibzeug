CREATE TABLE `collab_changes` (
	`file_id` text NOT NULL,
	`idx` integer NOT NULL,
	`change` text NOT NULL,
	`time` integer NOT NULL,
	`user` text NOT NULL,
	`user_original` text NOT NULL,
	PRIMARY KEY(`file_id`, `idx`),
	FOREIGN KEY (`file_id`) REFERENCES `collab_sessions`(`file_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `collab_session_ids` (
	`file_id` text NOT NULL,
	`session_id` text NOT NULL,
	`account` text NOT NULL,
	`index_user` integer NOT NULL,
	`seq` integer NOT NULL,
	`left_at` integer,
	PRIMARY KEY(`file_id`, `session_id`),
	FOREIGN KEY (`file_id`) REFERENCES `collab_sessions`(`file_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `collab_sessions` (
	`file_id` text PRIMARY KEY NOT NULL,
	`base_version` integer NOT NULL,
	`key` text NOT NULL,
	`stored_version` integer NOT NULL,
	`saved_index` integer NOT NULL,
	`next_index_user` integer NOT NULL,
	`editor_type` integer NOT NULL,
	`ended_at` integer,
	FOREIGN KEY (`file_id`) REFERENCES `nodes`(`id`) ON UPDATE no action ON DELETE cascade
);
