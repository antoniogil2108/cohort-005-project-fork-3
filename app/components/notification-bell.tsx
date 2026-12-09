import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import {
  Bell,
  Check,
  GraduationCap,
  MessageSquare,
  Receipt,
  Settings,
  UsersRound,
} from "lucide-react";
import { cn } from "~/lib/utils";
import { UserAvatar } from "~/components/user-avatar";
import {
  describeNotification,
  type FeedNotification,
  type NotificationIconGroup,
  type NotificationFeed,
  type NotificationFeedCredentials,
} from "~/lib/notification-feed";
import {
  emptyFeedState,
  withAllRead,
  withAllSeen,
  withPage,
  withRead,
  withReceived,
  type FeedState,
} from "~/lib/notification-feed-state";

// ─── Notification Feed: bell and popover ───
// Talks to the feed only through the `NotificationFeed` port. Without
// credentials (no vendor keys, or nobody signed in) the feed is empty.

async function openFeed(
  credentials: NotificationFeedCredentials,
  refreshUserToken: () => Promise<string>
): Promise<NotificationFeed> {
  // Loaded in the browser only: the vendor SDK can't run during SSR.
  const { knockNotificationFeed } = await import(
    "~/lib/knock-notification-feed.client"
  );
  return knockNotificationFeed(credentials, refreshUserToken);
}

function logFailure(action: string) {
  return (error: unknown) => {
    console.error(`[notifications] Couldn't ${action}`, error);
  };
}

/**
 * One feed and one live connection per signed-in person. A new person (the DevUI
 * switcher) tears the old connection down and opens a new one.
 */
function useNotificationFeed(credentials: NotificationFeedCredentials | null) {
  const [state, setState] = useState<FeedState>(emptyFeedState);
  const [feed, setFeed] = useState<NotificationFeed | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const loadingMoreRef = useRef(false);

  // Every layout load signs a fresh token. Keep the latest one for refreshes
  // instead of reconnecting on each navigation.
  const latestCredentials = useRef(credentials);
  latestCredentials.current = credentials;

  const userId = credentials?.userId ?? null;

  useEffect(() => {
    setState(emptyFeedState);
    setFeed(null);
    const initial = latestCredentials.current;
    if (userId === null || !initial) return;

    let cancelled = false;
    let opened: NotificationFeed | null = null;
    let unsubscribe = () => {};

    openFeed(initial, async () => {
      return latestCredentials.current?.userToken ?? initial.userToken;
    })
      .then(async (feed) => {
        if (cancelled) {
          feed.dispose();
          return;
        }
        opened = feed;
        unsubscribe = feed.subscribe((update) => {
          setState((current) => withReceived(current, update));
        });
        const page = await feed.listNotifications(null);
        const counts = await feed.counts();
        if (cancelled) return;
        setState((current) => ({ ...withPage(current, page), counts }));
        setFeed(feed);
      })
      .catch(logFailure("open the feed"));

    return () => {
      cancelled = true;
      unsubscribe();
      opened?.dispose();
    };
  }, [userId]);

  const hasMore = state.loadedFirstPage && state.nextCursor !== null;
  const nextCursor = state.nextCursor;

  const loadMore = useCallback(() => {
    if (!feed || !hasMore || loadingMoreRef.current) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    feed
      .listNotifications(nextCursor)
      .then((page) => {
        // Page counts can lag a bulk mark; the badge keeps its own.
        setState((current) => withPage(current, page));
      })
      .catch(logFailure("load more Notifications"))
      .finally(() => {
        loadingMoreRef.current = false;
        setLoadingMore(false);
      });
  }, [feed, hasMore, nextCursor]);

  const markRead = useCallback(
    (ids: string[]) => {
      setState((current) => withRead(current, ids, new Date().toISOString()));
      feed?.markRead(ids).catch(logFailure("mark a Notification read"));
    },
    [feed]
  );

  const markAllSeen = useCallback(() => {
    setState((current) => withAllSeen(current, new Date().toISOString()));
    feed?.markAllSeen().catch(logFailure("mark Notifications seen"));
  }, [feed]);

  const markAllRead = useCallback(() => {
    setState((current) => withAllRead(current, new Date().toISOString()));
    feed?.markAllRead().catch(logFailure("mark all Notifications read"));
  }, [feed]);

  return {
    ...state,
    hasMore,
    loadingMore,
    loadMore,
    markRead,
    markAllSeen,
    markAllRead,
  };
}

type Feed = ReturnType<typeof useNotificationFeed>;

function badgeText(unseen: number) {
  return unseen > 9 ? "9+" : String(unseen);
}

function timeAgo(iso: string) {
  const seconds = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

const iconGroupIcons: Record<NotificationIconGroup, typeof Bell> = {
  discussion: MessageSquare,
  refund: Receipt,
  team: UsersRound,
  enrollment: GraduationCap,
};

function NotificationRow({
  notification,
  onOpen,
  onMarkRead,
}: {
  notification: FeedNotification;
  onOpen: () => void;
  onMarkRead: () => void;
}) {
  const row = describeNotification(notification);
  const unread = notification.readAt === null;
  const IconGroupIcon = iconGroupIcons[row.iconGroup];

  return (
    <div className="flex items-center gap-3 px-4 py-2.5 hover:bg-accent">
      <span className="relative shrink-0">
        {notification.sender ? (
          <UserAvatar
            name={notification.sender.name}
            avatarUrl={notification.sender.avatarUrl}
            className={cn("size-9", !unread && "opacity-60")}
          />
        ) : (
          // Sent by Cadence itself, with no person behind it.
          <span
            className={cn(
              "flex size-9 items-center justify-center rounded-full bg-primary text-sm font-bold text-primary-foreground",
              !unread && "opacity-60"
            )}
          >
            C
          </span>
        )}
        <span className="absolute -bottom-0.5 -right-0.5 flex size-4 items-center justify-center rounded-full bg-popover text-muted-foreground ring-1 ring-border">
          <IconGroupIcon className="size-2.5" />
        </span>
      </span>
      <button
        type="button"
        onClick={onOpen}
        className="min-w-0 flex-1 text-left"
      >
        <span
          className={cn("block truncate text-sm", unread && "font-semibold")}
        >
          {row.title}
        </span>
        <span className="block truncate text-xs text-muted-foreground">
          {row.snippet} · {timeAgo(notification.insertedAt)}
        </span>
      </button>
      {unread && (
        <button
          type="button"
          onClick={onMarkRead}
          title="Mark as read"
          aria-label="Mark as read"
          className="shrink-0 rounded-full p-1 text-muted-foreground hover:bg-background hover:text-primary"
        >
          <Check className="size-4" />
        </button>
      )}
    </div>
  );
}

function NotificationPopover({
  feed,
  close,
}: {
  feed: Feed;
  close: () => void;
}) {
  const navigate = useNavigate();
  const sentinel = useRef<HTMLDivElement>(null);
  const { loadMore } = feed;

  useEffect(() => {
    const element = sentinel.current;
    if (!element) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) loadMore();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [loadMore]);

  function open(notification: FeedNotification) {
    if (notification.readAt === null) feed.markRead([notification.id]);
    const { href } = describeNotification(notification);
    // A row with no link only marks itself read; the popover stays open.
    if (!href) return;
    close();
    navigate(href);
  }

  return (
    <div
      role="dialog"
      aria-label="Notifications"
      className="fixed left-56 top-2 z-50 ml-2 flex max-h-[calc(100vh-1rem)] w-[26rem] flex-col overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-2xl"
    >
      <div className="flex items-center gap-2 bg-muted/60 px-4 py-3">
        <Bell className="size-4" />
        <h2 className="text-sm font-semibold">Notifications</h2>
        <button
          type="button"
          onClick={feed.markAllRead}
          disabled={feed.counts.unread === 0}
          className="ml-auto text-xs font-medium text-primary hover:underline disabled:opacity-40 disabled:hover:no-underline"
        >
          Mark all as read
        </button>
        <Link
          to="/settings"
          onClick={close}
          title="Notification settings"
          aria-label="Notification settings"
          className="rounded-md p-1 text-muted-foreground hover:bg-background hover:text-foreground"
        >
          <Settings className="size-4" />
        </Link>
      </div>
      <div className="flex-1 overflow-y-auto">
        {feed.notifications.map((notification) => (
          <NotificationRow
            key={notification.id}
            notification={notification}
            onOpen={() => open(notification)}
            onMarkRead={() => feed.markRead([notification.id])}
          />
        ))}
        {feed.notifications.length === 0 && !feed.hasMore && (
          <p className="px-4 py-10 text-center text-sm text-muted-foreground">
            You're all caught up.
          </p>
        )}
        <div
          ref={sentinel}
          className="p-3 text-center text-xs text-muted-foreground"
        >
          {feed.loadingMore
            ? "Loading…"
            : !feed.hasMore &&
              feed.notifications.length > 0 &&
              "That's everything."}
        </div>
      </div>
    </div>
  );
}

export function NotificationBell({
  credentials,
}: {
  credentials: NotificationFeedCredentials | null;
}) {
  const feed = useNotificationFeed(credentials);
  const [open, setOpen] = useState(false);
  const { counts, markAllSeen } = feed;

  // Opening the popover marks every Notification seen, loaded or not, which
  // clears the badge. Rows stay unread.
  useEffect(() => {
    if (open && counts.unseen > 0) markAllSeen();
  }, [open, counts.unseen, markAllSeen]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="relative rounded-md p-1.5 text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
        aria-label={
          counts.unseen > 0
            ? `Notifications (${counts.unseen} new)`
            : "Notifications"
        }
        aria-expanded={open}
      >
        <Bell className="size-4" />
        {counts.unseen > 0 && (
          <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-semibold leading-none text-white">
            {badgeText(counts.unseen)}
          </span>
        )}
      </button>

      {open && (
        <>
          <div
            className="fixed inset-0 z-40"
            onClick={() => setOpen(false)}
            aria-hidden
          />
          <NotificationPopover feed={feed} close={() => setOpen(false)} />
        </>
      )}
    </>
  );
}
