import { eq } from "drizzle-orm";
import { UserRole, users } from "~/db/schema";
import type { Db, Queryable } from "~/db";
import {
  syncUserSafely,
  type NotificationPerson,
  type Notifications,
} from "~/lib/notifications.server";

// ─── Users ───
// Creating and editing users, keeping Notifications in step with each change
// to who they are (name, email, avatar). A failed sync is logged and never
// fails the action.
//
// Every function takes the database first and Notifications next, so tests
// can hand in an in-memory database and the fake. Uses positional parameters
// (project convention).

type User = typeof users.$inferSelect;

/** A user as Notifications name them: who they are, never their role. */
export function toNotificationPerson(user: User): NotificationPerson {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    avatarUrl: user.avatarUrl,
  };
}

/** `toNotificationPerson` by id, or undefined if there's no such user. */
export function getNotificationPerson(
  db: Queryable,
  userId: number
): NotificationPerson | undefined {
  const user = db.select().from(users).where(eq(users.id, userId)).get();
  return user && toNotificationPerson(user);
}

/**
 * Signs up a new Student, or finds the existing user with that email (signup
 * then just logs them in). Only a new user is synced.
 */
export async function signUp(
  db: Db,
  notifications: Notifications,
  name: string,
  email: string
): Promise<{ user: User; created: boolean }> {
  const existing = db.select().from(users).where(eq(users.email, email)).get();
  if (existing) return { user: existing, created: false };

  const user = db
    .insert(users)
    .values({ name, email, role: UserRole.Student, avatarUrl: null })
    .returning()
    .get();
  await syncUserSafely(notifications, toNotificationPerson(user));
  return { user, created: true };
}

/**
 * Saves a user's own profile from /settings. Syncs only when the name changed,
 * because the bio isn't part of their Notification identity.
 */
export async function updateProfile(
  db: Db,
  notifications: Notifications,
  userId: number,
  name: string,
  bio: string | null
): Promise<User> {
  const before = db.select().from(users).where(eq(users.id, userId)).get();
  const user = db
    .update(users)
    .set({ name, bio })
    .where(eq(users.id, userId))
    .returning()
    .get();
  if (before?.name !== user.name) {
    await syncUserSafely(notifications, toNotificationPerson(user));
  }
  return user;
}

/**
 * Syncs every user, one at a time to stay under the vendor's rate limit.
 * Used by the seed and the one-off backfill. A failed user is logged and
 * reported, and the rest still sync.
 */
export async function syncAllUsers(
  db: Db,
  notifications: Notifications
): Promise<{ synced: number; failed: number[] }> {
  const failed: number[] = [];
  let synced = 0;
  for (const user of db.select().from(users).all()) {
    try {
      await notifications.syncUser(toNotificationPerson(user));
      synced++;
    } catch (error) {
      console.error(`[notifications] Failed to sync user ${user.id}`, error);
      failed.push(user.id);
    }
  }
  return { synced, failed };
}

/** A Platform Admin's edit of a user's name and email. Role is not synced. */
export async function updateUserAsAdmin(
  db: Db,
  notifications: Notifications,
  userId: number,
  name: string,
  email: string
): Promise<User> {
  const user = db
    .update(users)
    .set({ name, email })
    .where(eq(users.id, userId))
    .returning()
    .get();
  await syncUserSafely(notifications, toNotificationPerson(user));
  return user;
}
