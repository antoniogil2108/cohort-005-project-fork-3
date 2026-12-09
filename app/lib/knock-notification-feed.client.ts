import Knock, {
  type FeedEventPayload,
  type FeedItem,
  type FeedResponse,
} from "@knocklabs/client";
import {
  toFeedNotification,
  type FeedCounts,
  type FeedNotification,
  type NotificationFeed,
  type NotificationFeedCredentials,
} from "~/lib/notification-feed";

// ─── Knock adapter for the Notification Feed ───
// The only code that imports `@knocklabs/client`. Browser only: create it in an
// effect, never during server rendering.
//
// One adapter holds one Knock instance, one feed and one socket connection for
// one person. `dispose` tears all of it down; open a new adapter for a new person.
// Live updates come over Knock's socket (`listenForUpdates`). Nothing polls:
// polling hits Knock's rate limit.

const PAGE_SIZE = 20;

function toNotification(item: FeedItem): FeedNotification | null {
  const actor = item.actors[0];
  const sender =
    actor && "name" in actor
      ? { name: actor.name ?? "Someone", avatarUrl: actor.avatar ?? null }
      : null;

  return toFeedNotification(
    {
      id: item.id,
      sender,
      insertedAt: item.inserted_at,
      seenAt: item.seen_at,
      readAt: item.read_at,
    },
    item.data ?? {}
  );
}

function toNotifications(items: FeedItem[]) {
  return items.flatMap((item) => toNotification(item) ?? []);
}

function toCounts(meta: FeedResponse["meta"]): FeedCounts {
  return { unseen: meta.unseen_count, unread: meta.unread_count };
}

function isFeedResponse(value: unknown): value is FeedResponse {
  return (
    typeof value === "object" &&
    value !== null &&
    "entries" in value &&
    "meta" in value &&
    "page_info" in value
  );
}

export function knockNotificationFeed(
  credentials: NotificationFeedCredentials,
  /** Called shortly before the user token expires; returns a fresh one. */
  refreshUserToken?: () => Promise<string>
): NotificationFeed {
  const knock = new Knock(credentials.publicKey);
  knock.authenticate(
    { id: String(credentials.userId) },
    credentials.userToken,
    refreshUserToken ? { onUserTokenExpiring: refreshUserToken } : undefined
  );

  const feed = knock.feeds.initialize(credentials.channelId, {
    page_size: PAGE_SIZE,
    archived: "exclude",
    status: "all",
  });
  feed.listenForUpdates();

  let latestCounts: FeedCounts | null = null;

  async function fetchPage(cursor: string | null) {
    const result = await feed.fetch(cursor ? { after: cursor } : {});
    if (!result || result.status !== "ok" || !isFeedResponse(result.data)) {
      throw new Error("Couldn't load Notifications");
    }
    latestCounts = toCounts(result.data.meta);
    return result.data;
  }

  return {
    async listNotifications(cursor) {
      const page = await fetchPage(cursor);
      return {
        notifications: toNotifications(page.entries),
        nextCursor: page.page_info.after,
      };
    },

    async counts() {
      if (latestCounts) return latestCounts;
      const page = await fetchPage(null);
      return toCounts(page.meta);
    },

    subscribe(listener) {
      const onRealtime = (payload: FeedEventPayload) => {
        latestCounts = toCounts(payload.metadata);
        listener({
          received: toNotifications(payload.items),
          counts: latestCounts,
        });
      };
      feed.on("items.received.realtime", onRealtime);
      return () => feed.off("items.received.realtime", onRealtime);
    },

    async markRead(ids) {
      // Knock rejects a batch status update with no ids (422).
      if (ids.length === 0) return;
      // By message id: the same request `feed.markAsRead` makes, without
      // needing whole `FeedItem`s for ones this adapter may not hold.
      await knock.messages.batchUpdateStatuses(ids, "read");
    },

    // Bulk by channel: covers Notifications that haven't been loaded.
    async markAllSeen() {
      await feed.markAllAsSeen();
    },

    async markAllRead() {
      await feed.markAllAsRead();
    },

    dispose() {
      feed.dispose();
      knock.teardown();
    },
  };
}
