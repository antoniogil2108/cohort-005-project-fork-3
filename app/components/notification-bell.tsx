import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { Bell } from "lucide-react";
import { cn } from "~/lib/utils";
import { UserAvatar } from "~/components/user-avatar";
import {
  describeNotification,
  type FeedCounts,
  type FeedNotification,
  type NotificationFeed,
  type NotificationFeedCredentials,
} from "~/lib/notification-feed";

// ─── Notification Feed: bell and popover ───
// Talks to the feed only through the `NotificationFeed` port. Without
// credentials (no vendor keys, or nobody signed in) the feed is empty.

type FeedState = {
  notifications: FeedNotification[];
  counts: FeedCounts;
};

const EMPTY: FeedState = {
  notifications: [],
  counts: { unseen: 0, unread: 0 },
};

/** Newest first, without duplicates. */
function mergeNewestFirst(
  existing: FeedNotification[],
  received: FeedNotification[]
) {
  const byId = new Map(existing.map((n) => [n.id, n]));
  for (const n of received) byId.set(n.id, n);
  return [...byId.values()].sort((a, b) =>
    b.insertedAt.localeCompare(a.insertedAt)
  );
}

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

/**
 * One feed and one live connection per signed-in user. A new user (the DevUI
 * switcher) tears the old connection down and opens a new one.
 */
function useNotificationFeed(credentials: NotificationFeedCredentials | null) {
  const [state, setState] = useState<FeedState>(EMPTY);

  // Every layout load signs a fresh token. Keep the latest one for refreshes
  // instead of reconnecting on each navigation.
  const latestCredentials = useRef(credentials);
  latestCredentials.current = credentials;

  const userId = credentials?.userId ?? null;

  useEffect(() => {
    setState(EMPTY);
    const initial = latestCredentials.current;
    if (userId === null || !initial) return;

    let cancelled = false;
    let feed: NotificationFeed | null = null;
    let unsubscribe = () => {};

    openFeed(initial, async () => {
      return latestCredentials.current?.userToken ?? initial.userToken;
    })
      .then(async (opened) => {
        if (cancelled) {
          opened.dispose();
          return;
        }
        feed = opened;
        unsubscribe = opened.subscribe(({ received, counts }) => {
          setState((current) => ({
            notifications: mergeNewestFirst(current.notifications, received),
            counts,
          }));
        });
        const page = await opened.listNotifications(null);
        const counts = await opened.counts();
        if (cancelled) return;
        setState((current) => ({
          notifications: mergeNewestFirst(
            current.notifications,
            page.notifications
          ),
          counts,
        }));
      })
      .catch((error) => {
        console.error("[notifications] Couldn't open the feed", error);
      });

    return () => {
      cancelled = true;
      unsubscribe();
      feed?.dispose();
    };
  }, [userId]);

  return state;
}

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

function NotificationRow({
  notification,
  onOpen,
}: {
  notification: FeedNotification;
  onOpen: () => void;
}) {
  const row = describeNotification(notification);
  const unread = notification.readAt === null;
  const content = (
    <div className="flex items-start gap-3 px-4 py-3 hover:bg-accent">
      {notification.sender ? (
        <UserAvatar
          name={notification.sender.name}
          avatarUrl={notification.sender.avatarUrl}
          className="size-9 shrink-0"
        />
      ) : (
        <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-bold text-primary-foreground">
          C
        </div>
      )}
      <div className="min-w-0 flex-1">
        <p className={cn("text-sm", unread && "font-semibold")}>{row.title}</p>
        <p className="truncate text-xs text-muted-foreground">
          {row.snippet} · {timeAgo(notification.insertedAt)}
        </p>
      </div>
    </div>
  );

  return row.href ? (
    <Link to={row.href} onClick={onOpen} className="block">
      {content}
    </Link>
  ) : (
    content
  );
}

export function NotificationBell({
  credentials,
}: {
  credentials: NotificationFeedCredentials | null;
}) {
  const { notifications, counts } = useNotificationFeed(credentials);
  const [open, setOpen] = useState(false);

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
          <div
            role="dialog"
            aria-label="Notifications"
            className="fixed left-56 top-2 z-50 ml-2 flex max-h-[calc(100vh-1rem)] w-[26rem] flex-col overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-lg"
          >
            <div className="flex items-center gap-2 border-b px-4 py-3">
              <Bell className="size-4" />
              <h2 className="text-sm font-semibold">Notifications</h2>
            </div>
            {notifications.length === 0 ? (
              <p className="px-4 py-10 text-center text-sm text-muted-foreground">
                You're all caught up.
              </p>
            ) : (
              <div className="divide-y overflow-y-auto">
                {notifications.map((notification) => (
                  <NotificationRow
                    key={notification.id}
                    notification={notification}
                    onOpen={() => setOpen(false)}
                  />
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </>
  );
}
