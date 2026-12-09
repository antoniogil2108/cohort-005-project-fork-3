import {
  isNotificationKind,
  notificationDataSchemas,
  snippetOf,
  type NotificationData,
  type NotificationKind,
} from "~/lib/notification-kinds";
import { formatPrice } from "~/lib/utils";

// ─── Notification Feed (browser) ───
// Cadence's interface to a person's Notification Feed. The feed components
// use only this. The Knock adapter (`knock-notification-feed.client.ts`) is
// the only code that touches `@knocklabs/client`.
//
// One feed per signed-in user: it holds one live connection, and `dispose`
// closes it. When the DevUI user changes, dispose the old feed and open a new
// one with the new credentials. Nothing polls: live updates arrive through
// `subscribe`.

/** What the server hands the browser so it can open the feed. */
export type NotificationFeedCredentials = {
  userId: number;
  /** Signed for `userId` only: it can't read anyone else's feed. */
  userToken: string;
  publicKey: string;
  channelId: string;
};

export type NotificationSender = {
  name: string;
  avatarUrl: string | null;
};

type FeedNotificationFor<K extends NotificationKind> = {
  id: string;
  kind: K;
  data: NotificationData[K];
  /** Null when Cadence itself sent it. */
  sender: NotificationSender | null;
  insertedAt: string;
  seenAt: string | null;
  readAt: string | null;
};

export type FeedNotification = {
  [K in NotificationKind]: FeedNotificationFor<K>;
}[NotificationKind];

/**
 * Builds a `FeedNotification` from data stored with the vendor, which carries
 * `kind` alongside the kind's fields. Null when the kind is unknown or the data
 * doesn't match it (an adapter skips such rows).
 */
export function toFeedNotification(
  fields: Omit<FeedNotification, "kind" | "data">,
  rawData: Record<string, unknown>
): FeedNotification | null {
  const kind = rawData.kind;
  if (!isNotificationKind(kind)) return null;
  const parsed = notificationDataSchemas[kind].safeParse(rawData);
  if (!parsed.success) return null;
  // `data` was parsed with `kind`'s own schema, so they match; TypeScript
  // can't follow that link across a union of kinds.
  return { ...fields, kind, data: parsed.data } as FeedNotification;
}

export type FeedCounts = {
  unseen: number;
  unread: number;
};

export type FeedPage = {
  /** Newest first. */
  notifications: FeedNotification[];
  /** Pass to `listNotifications` for the next (older) page. Null at the end. */
  nextCursor: string | null;
};

export type FeedUpdate = {
  /** Notifications that just arrived, newest first. */
  received: FeedNotification[];
  counts: FeedCounts;
};

export interface NotificationFeed {
  listNotifications(cursor: string | null): Promise<FeedPage>;
  counts(): Promise<FeedCounts>;
  /** Live updates. Returns a function that unsubscribes. */
  subscribe(listener: (update: FeedUpdate) => void): () => void;
  /** Closes the live connection. */
  dispose(): void;
}

// ─── Row text ───
// Written by Cadence from the Notification's data, never by the vendor.

export type NotificationRow = {
  title: string;
  snippet: string;
  /** The most specific place in Cadence for it, if there is one. */
  href: string | null;
};

export function describeNotification(
  notification: FeedNotification
): NotificationRow {
  switch (notification.kind) {
    case "discussion-reply": {
      const { data, sender } = notification;
      return {
        title: `${sender?.name ?? "Someone"} replied to your question on ${data.lessonTitle}`,
        snippet: data.snippet,
        href: `/courses/${data.courseSlug}/lessons/${data.lessonId}#comment-${data.commentId}`,
      };
    }
    case "refund-requested": {
      const { data } = notification;
      return {
        title: `Your refund request for ${data.courseTitle} is under review`,
        snippet: `We'll let you know when it's decided. The refund is for ${formatPrice(data.amount)}.`,
        href: null,
      };
    }
    case "refund-request-opened": {
      const { data, sender } = notification;
      return {
        title: `${sender?.name ?? "Someone"} asked for a ${formatPrice(data.amount)} refund on ${data.courseTitle}`,
        snippet: snippetOf(data.reason),
        href: "/admin/refunds",
      };
    }
    case "refund-approved": {
      const { data } = notification;
      const refunded = `${formatPrice(data.amount)} is on its way back to you.`;
      return {
        title: `Your refund request for ${data.courseTitle} was approved`,
        snippet: data.note ? `${refunded} ${snippetOf(data.note)}` : refunded,
        href: null,
      };
    }
    case "refund-declined": {
      const { data } = notification;
      return {
        title: `Your refund request for ${data.courseTitle} was declined`,
        snippet: `${snippetOf(data.note)} You can raise a new refund request if something changes.`,
        href: null,
      };
    }
  }
}
