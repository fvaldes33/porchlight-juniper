CREATE TABLE `networks` (
	`id` text PRIMARY KEY NOT NULL,
	`label` text NOT NULL,
	`entry` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `networks_entry_unique` ON `networks` (`entry`);--> statement-breakpoint
CREATE TABLE `settings` (
	`id` integer PRIMARY KEY NOT NULL,
	`setup_complete` integer DEFAULT false NOT NULL,
	`access_mode` text DEFAULT 'network' NOT NULL,
	`caregiver_enabled` integer DEFAULT false NOT NULL,
	`caregiver_pin_hash` text,
	`caregiver_pin_salt` text,
	`caregiver_pin_iterations` integer,
	`assistant_enabled` integer DEFAULT true NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "settings_single_row" CHECK("settings"."id" = 1),
	CONSTRAINT "settings_access_mode" CHECK("settings"."access_mode" IN ('network', 'invite', 'public')),
	CONSTRAINT "settings_caregiver_pin_complete" CHECK(("settings"."caregiver_pin_hash" IS NULL) = ("settings"."caregiver_pin_salt" IS NULL) AND ("settings"."caregiver_pin_hash" IS NULL) = ("settings"."caregiver_pin_iterations" IS NULL))
);
--> statement-breakpoint
CREATE TABLE `stays` (
	`id` text PRIMARY KEY NOT NULL,
	`label` text NOT NULL,
	`starts_on` text NOT NULL,
	`ends_on` text NOT NULL,
	`created_at` integer NOT NULL,
	`revoked_at` integer,
	CONSTRAINT "stays_dates_in_order" CHECK("stays"."ends_on" >= "stays"."starts_on")
);
--> statement-breakpoint
CREATE INDEX `stays_starts_on_idx` ON `stays` (`starts_on`);