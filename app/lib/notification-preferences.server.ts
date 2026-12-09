import { and, eq } from "drizzle-orm";
import {
  coupons,
  purchases,
  TeamMemberRole,
  teamMembers,
  UserRole,
  users,
} from "~/db/schema";
import {
  notificationCategories,
  type NotificationCategory,
} from "~/lib/notification-kinds";
import type { Notifications } from "~/lib/notifications.server";
import type { Db } from "~/lib/refunds.server";

// ─── Notification preferences ───
// Which Notification categories a person can turn on or off on /settings, and
// saving their choices.

/**
 * The categories whose switches show for this person, depending on what they
 * are or have, in catalogue order. A hidden category keeps its default.
 */
export function visibleNotificationCategories(
  db: Db,
  userId: number
): NotificationCategory[] {
  const role = db
    .select({ role: users.role })
    .from(users)
    .where(eq(users.id, userId))
    .get()?.role;
  const isInstructor = role === UserRole.Instructor;
  const hasPurchase = !!db
    .select({ id: purchases.id })
    .from(purchases)
    .where(eq(purchases.userId, userId))
    .get();
  // A Team Licence is the coupons (Seats) a team got from a Purchase.
  const isTeamLicenceAdmin = !!db
    .select({ id: teamMembers.id })
    .from(teamMembers)
    .innerJoin(coupons, eq(coupons.teamId, teamMembers.teamId))
    .where(
      and(
        eq(teamMembers.userId, userId),
        eq(teamMembers.role, TeamMemberRole.Admin)
      )
    )
    .get();

  const shows: Record<NotificationCategory, boolean> = {
    "refund-request-updates": hasPurchase,
    "open-refund-requests": role === UserRole.Admin,
    "seat-claims": isTeamLicenceAdmin,
    enrollments: isInstructor,
    "discussion-questions": isInstructor,
    "discussion-replies": true,
  };
  return notificationCategories.filter((category) => shows[category]);
}

export type NotificationSetting = {
  category: NotificationCategory;
  enabled: boolean;
};

/**
 * The switches for this person's Notifications card: each visible category
 * and whether it's on. Throws if the vendor fails.
 */
export async function getNotificationSettings(
  db: Db,
  notifications: Notifications,
  userId: number
): Promise<NotificationSetting[]> {
  const preferences = await notifications.getPreferences(userId);
  return visibleNotificationCategories(db, userId).map((category) => ({
    category,
    enabled: preferences[category],
  }));
}

export type SetNotificationPreferenceResult =
  | { ok: true }
  | { ok: false; error: string };

/**
 * Turns one category on or off on the Notification Feed. Only a category
 * whose switch shows for this person can change: a hidden one keeps its
 * default. Throws if the vendor fails.
 */
export async function setNotificationPreference(
  db: Db,
  notifications: Notifications,
  userId: number,
  category: NotificationCategory,
  enabled: boolean
): Promise<SetNotificationPreferenceResult> {
  if (!visibleNotificationCategories(db, userId).includes(category)) {
    return { ok: false, error: "You can't change that notification setting." };
  }
  await notifications.setPreference(userId, category, "feed", enabled);
  return { ok: true };
}
