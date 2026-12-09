import {
  defaultNotificationPreferences,
  type NotificationCategory,
  type NotificationChannel,
  type NotificationData,
  type NotificationKind,
  type NotificationPreferences,
} from "~/lib/notification-kinds";
import type { NotificationFeedCredentials } from "~/lib/notification-feed";
import { knockNotificationsFromEnv } from "~/lib/knock-notifications.server";

// ─── Notifications ───
// Cadence's way to send Notifications, shaped like `MailTransport`. Services
// take a `Notifications` as a parameter, right after `db`, so tests hand in the
// in-memory fake.
//
// Adapters:
// - Knock (`knock-notifications.server.ts`): the real one. Only that file
//   knows about Knock.
// - `fakeNotifications()`: records every call, for vitest.
// - `loggingNotifications()`: logs instead of sending. Used when the Knock
//   secret key is missing, like the `.outbox` mail fallback. The browser then
//   gets no feed credentials and the Notification Feed stays empty.
//
// Sending is best-effort: callers trigger after their write commits and use
// `notifySafely`, so a failed Notification never fails the domain action.

/** A person on Cadence (any role), with the identity the vendor upserts inline on send. */
export type NotificationPerson = {
  id: number;
  name: string;
  email: string;
  avatarUrl: string | null;
};

type TriggerFor<K extends NotificationKind> = {
  kind: K;
  recipients: NotificationPerson[];
  /** Who caused it. Null when Cadence itself sends it. */
  sender: NotificationPerson | null;
  data: NotificationData[K];
  /** One per domain event, e.g. `discussion-reply:<commentId>`. */
  idempotencyKey: string;
};

export type NotificationTrigger = {
  [K in NotificationKind]: TriggerFor<K>;
}[NotificationKind];

export interface Notifications {
  notify(notification: NotificationTrigger): Promise<void>;
  /**
   * Archives every Notification whose data has this `commentId`, so they drop
   * out of their recipients' feeds. Only the comment's own Notifications: a
   * question's replies keep theirs.
   */
  archiveForComment(commentId: number): Promise<void>;
  /**
   * Upserts the person's identity (name, email, avatar) with the vendor, and
   * writes `defaultNotificationPreferences` only if they have no
   * preferences yet. Role is never synced.
   */
  syncUser(person: NotificationPerson): Promise<void>;
  /**
   * The person's preferences on the Notification Feed. A category they have no
   * preference for reads as its default.
   */
  getPreferences(userId: number): Promise<NotificationPreferences>;
  /**
   * Turns one category on or off on one channel. Reads the person's preferences
   * and merges the change, so every other preference stays as it was.
   */
  setPreference(
    userId: number,
    category: NotificationCategory,
    channel: NotificationChannel,
    enabled: boolean
  ): Promise<void>;
  /**
   * Signs a user token (RS256, subject = the Cadence user id) and bundles it
   * with what the browser's Notification Feed needs. Null when the feed is
   * off (no vendor keys).
   */
  signUserToken(userId: number): Promise<NotificationFeedCredentials | null>;
}

/**
 * Sends a Notification, catching and logging any failure. Use it after the
 * domain write has committed: Notifications must never fail the action.
 */
export async function notifySafely(
  notifications: Notifications,
  notification: NotificationTrigger
): Promise<void> {
  try {
    await notifications.notify(notification);
  } catch (error) {
    console.error(
      `[notifications] Failed to send ${notification.kind} (${notification.idempotencyKey})`,
      error
    );
  }
}

/**
 * Archives a comment's Notifications, catching and logging any failure. Use it
 * after the soft delete has committed.
 */
export async function archiveForCommentSafely(
  notifications: Notifications,
  commentId: number
): Promise<void> {
  try {
    await notifications.archiveForComment(commentId);
  } catch (error) {
    console.error(
      `[notifications] Failed to archive Notifications for comment ${commentId}`,
      error
    );
  }
}

/**
 * Syncs a person, catching and logging any failure. A failed sync must never
 * fail the action that caused it (signup, a profile edit, the seed).
 */
export async function syncUserSafely(
  notifications: Notifications,
  person: NotificationPerson
): Promise<void> {
  try {
    await notifications.syncUser(person);
  } catch (error) {
    console.error(`[notifications] Failed to sync user ${person.id}`, error);
  }
}

/**
 * Records every Notification in `sent`, every archived comment id in
 * `archivedComments` and every sync in `synced`, and keeps each synced person's
 * preferences in `preferences`. Replace a method to make it fail.
 */
export function fakeNotifications(): Notifications & {
  sent: NotificationTrigger[];
  archivedComments: number[];
  synced: NotificationPerson[];
  preferences: Map<number, NotificationPreferences>;
} {
  const sent: NotificationTrigger[] = [];
  const archivedComments: number[] = [];
  const synced: NotificationPerson[] = [];
  const preferences = new Map<number, NotificationPreferences>();
  return {
    sent,
    archivedComments,
    synced,
    preferences,
    async notify(notification) {
      sent.push(notification);
    },
    async archiveForComment(commentId) {
      archivedComments.push(commentId);
    },
    async syncUser(person) {
      synced.push(person);
      if (!preferences.has(person.id)) {
        preferences.set(person.id, { ...defaultNotificationPreferences });
      }
    },
    async getPreferences(userId) {
      return { ...defaultNotificationPreferences, ...preferences.get(userId) };
    },
    async setPreference(userId, category, _channel, enabled) {
      preferences.set(userId, {
        ...defaultNotificationPreferences,
        ...preferences.get(userId),
        [category]: enabled,
      });
    },
    async signUserToken(userId) {
      return {
        userId,
        userToken: `fake-token-${userId}`,
        publicKey: "fake-public-key",
        channelId: "fake-channel",
      };
    },
  };
}

export function loggingNotifications(): Notifications {
  return {
    async notify(notification) {
      console.info(
        `[notifications] ${notification.kind} → ${notification.recipients
          .map((r) => r.id)
          .join(", ")} (${notification.idempotencyKey})`,
        notification.data
      );
    },
    async archiveForComment(commentId) {
      console.info(`[notifications] archive Notifications for comment ${commentId}`);
    },
    async syncUser(person) {
      console.info(`[notifications] sync user ${person.id} (${person.email})`);
    },
    async getPreferences() {
      return { ...defaultNotificationPreferences };
    },
    async setPreference(userId, category, channel, enabled) {
      console.info(
        `[notifications] user ${userId}: ${category} on ${channel} → ${enabled ? "on" : "off"}`
      );
    },
    async signUserToken() {
      return null;
    },
  };
}

let defaultInstance: Notifications | undefined;

/** Knock when its keys are configured, otherwise the logging adapter. */
export function defaultNotifications(): Notifications {
  defaultInstance ??= knockNotificationsFromEnv() ?? loggingNotifications();
  return defaultInstance;
}
