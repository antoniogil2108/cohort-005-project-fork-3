// One-off backfill: syncs every existing user in data.db to Notifications
// (Knock), upserting their name, email and avatar and writing the default
// preferences (all on except Enrollments) to anyone who has none yet. Safe to
// re-run: preferences a user already has are left alone.
//
// Run with: npm run notifications:backfill-users
// Needs the Knock keys in .env; without them it only logs.

import { db } from "../app/db";
import { syncAllUsers } from "../app/lib/users.server";
import { defaultNotifications } from "../app/lib/notifications.server";

const { synced, failed } = await syncAllUsers(db, defaultNotifications());

console.log(`Synced ${synced} users for Notifications.`);
if (failed.length > 0) {
  console.error(`Failed to sync users: ${failed.join(", ")}. Re-run to retry.`);
  process.exitCode = 1;
}
