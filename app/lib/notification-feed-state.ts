import type {
  FeedCounts,
  FeedNotification,
  FeedPage,
  FeedUpdate,
} from "~/lib/notification-feed";

// ─── Notification Feed state in the browser ───
// What the bell and popover hold: the Notifications loaded so far (newest
// first), where the next older page starts, and the counts for the badge.
// Pure, so every change the popover makes is unit-testable.

export type FeedState = {
  notifications: FeedNotification[];
  counts: FeedCounts;
  /** Where the next older page starts. Null at the end, or before page one. */
  nextCursor: string | null;
  loadedFirstPage: boolean;
};

export const emptyFeedState: FeedState = {
  notifications: [],
  counts: { unseen: 0, unread: 0 },
  nextCursor: null,
  loadedFirstPage: false,
};

/** Newest first, without duplicates; later copies win. */
function mergeNewestFirst(
  existing: FeedNotification[],
  incoming: FeedNotification[]
) {
  const byId = new Map(existing.map((n) => [n.id, n]));
  for (const n of incoming) byId.set(n.id, n);
  return [...byId.values()].sort((a, b) =>
    b.insertedAt.localeCompare(a.insertedAt)
  );
}

/** A page from `listNotifications` arrived. */
export function withPage(state: FeedState, page: FeedPage): FeedState {
  return {
    ...state,
    notifications: mergeNewestFirst(state.notifications, page.notifications),
    nextCursor: page.nextCursor,
    loadedFirstPage: true,
  };
}

/** Notifications arrived live; the vendor's counts replace ours. */
export function withReceived(state: FeedState, update: FeedUpdate): FeedState {
  return {
    ...state,
    notifications: mergeNewestFirst(state.notifications, update.received),
    counts: update.counts,
  };
}

/** The person marked these Notifications read (the ✓, or opening a row). */
export function withRead(
  state: FeedState,
  ids: string[],
  now: string
): FeedState {
  const marking = new Set(ids);
  let newlyRead = 0;
  const notifications = state.notifications.map((n) => {
    if (!marking.has(n.id) || n.readAt !== null) return n;
    newlyRead++;
    return { ...n, readAt: now };
  });
  return {
    ...state,
    notifications,
    counts: {
      ...state.counts,
      unread: Math.max(0, state.counts.unread - newlyRead),
    },
  };
}

/**
 * Every Notification is now seen, including ones not loaded yet: the badge
 * clears. Seen isn't read, so rows stay unread.
 */
export function withAllSeen(state: FeedState, now: string): FeedState {
  return {
    ...state,
    notifications: state.notifications.map((n) =>
      n.seenAt === null ? { ...n, seenAt: now } : n
    ),
    counts: { ...state.counts, unseen: 0 },
  };
}

/** Every Notification is now read, including ones not loaded yet. */
export function withAllRead(state: FeedState, now: string): FeedState {
  return {
    ...state,
    notifications: state.notifications.map((n) =>
      n.readAt === null ? { ...n, readAt: now } : n
    ),
    counts: { ...state.counts, unread: 0 },
  };
}
