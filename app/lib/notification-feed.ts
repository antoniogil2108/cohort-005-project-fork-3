import {
  isNotificationKind,
  notificationDataSchemas,
  snippetOf,
  type NotificationData,
  type NotificationKind,
} from "~/lib/notification-kinds";
import type { z } from "zod";
import { formatPrice } from "~/lib/utils";

// ─── Notification Feed (browser) ───
// Cadence's interface to a person's Notification Feed. The feed components
// use only this. The Knock adapter (`knock-notification-feed.client.ts`) is
// the only code that touches `@knocklabs/client`.
//
// One feed per signed-in person: it holds one live connection, and `dispose`
// closes it. When the person picked in DevUI changes, dispose the old feed and
// open a new one with the new credentials. Nothing polls: live updates arrive
// through `subscribe`.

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

/** A Notification of kind `K`; one of any kind when `K` is left out. */
export type FeedNotification<K extends NotificationKind = NotificationKind> = {
  [P in K]: FeedNotificationFor<P>;
}[K];

/**
 * Each kind's schema, typed by kind, so a schema looked up by a generic kind
 * parses to that kind's data.
 */
const dataSchemas: {
  [K in NotificationKind]: z.ZodType<NotificationData[K]>;
} = notificationDataSchemas;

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
  return parseFeedNotification(kind, fields, rawData);
}

function parseFeedNotification<K extends NotificationKind>(
  kind: K,
  fields: Omit<FeedNotification, "kind" | "data">,
  rawData: Record<string, unknown>
): FeedNotification<K> | null {
  const parsed = dataSchemas[kind].safeParse(rawData);
  if (!parsed.success) return null;
  return { ...fields, kind, data: parsed.data };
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
  /** Marks these Notifications read. No ids sends nothing. */
  markRead(ids: string[]): Promise<void>;
  /** Marks every Notification seen, including ones not loaded yet. */
  markAllSeen(): Promise<void>;
  /** Marks every Notification read, including ones not loaded yet. */
  markAllRead(): Promise<void>;
  /** Closes the live connection. */
  dispose(): void;
}

// ─── Row text ───
// Written by Cadence from the Notification's data, never by the vendor.

/**
 * Which small icon is inset on a row's avatar. Not the same as the
 * preference `NotificationCategory` in `notification-kinds.ts`.
 */
export type NotificationIconGroup = "discussion" | "refund" | "team" | "enrollment";

const notificationIconGroups: Record<NotificationKind, NotificationIconGroup> = {
  "discussion-question": "discussion",
  "discussion-reply": "discussion",
  "refund-requested": "refund",
  "refund-request-opened": "refund",
  "refund-approved": "refund",
  "refund-declined": "refund",
  "seat-claimed": "team",
  "enrollment-created": "enrollment",
};

export type NotificationRow = {
  iconGroup: NotificationIconGroup;
  title: string;
  snippet: string;
  /** The most specific place in Cadence for it, if there is one. */
  href: string | null;
};

export function describeNotification(
  notification: FeedNotification
): NotificationRow {
  return {
    iconGroup: notificationIconGroups[notification.kind],
    ...rowText(notification),
  };
}

function rowText(
  notification: FeedNotification
): Omit<NotificationRow, "iconGroup"> {
  switch (notification.kind) {
    case "discussion-question": {
      const { data, sender } = notification;
      return {
        title: `${sender?.name ?? "Someone"} asked a question on ${data.lessonTitle}`,
        snippet: data.snippet,
        href: `/courses/${data.courseSlug}/lessons/${data.lessonId}#comment-${data.commentId}`,
      };
    }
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
        href: refundRequestHref(data.refundRequestId),
      };
    }
    case "refund-declined": {
      const { data } = notification;
      return {
        title: `Your refund request for ${data.courseTitle} was declined`,
        snippet: `${snippetOf(data.note)} You can raise a new refund request if something changes.`,
        href: refundRequestHref(data.refundRequestId),
      };
    }
    case "seat-claimed": {
      const { data, sender } = notification;
      return {
        title: `${sender?.name ?? "Someone"} claimed a Seat on ${data.courseTitle}`,
        snippet: seatsLeftText(data.seatsLeft),
        href: "/team",
      };
    }
    case "enrollment-created": {
      const { data, sender } = notification;
      return {
        title: `${sender?.name ?? "Someone"} enrolled in ${data.courseTitle}`,
        snippet: "A new Student on your course.",
        href: `/instructor/${data.courseId}/students`,
      };
    }
  }
}

/**
 * The buyer's own Refund Request in the list on their Settings page, which
 * shows every Refund Request they raised, Team Licences included.
 */
function refundRequestHref(refundRequestId: number) {
  return `/settings#refund-request-${refundRequestId}`;
}

function seatsLeftText(seatsLeft: number) {
  if (seatsLeft === 0) return "No Seats left.";
  return `${seatsLeft} ${seatsLeft === 1 ? "Seat" : "Seats"} left.`;
}
