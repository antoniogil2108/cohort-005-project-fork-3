// PROTOTYPE — throwaway. Three radically different Notification Feed variants
// for "What does the Notification Feed look like in Cadence?", switchable via
// `?variant=` and the floating bar. All three read the real Knock Development
// feed of whichever user the DevUI has selected, using a signed user token.
//
//   A  Bell popover      bell in the sidebar header, popover list, badge = unseen
//   B  Sidebar + drawer  "Notifications" nav item, slide-over drawer, badge = unread
//   C  Full page         "Notifications" nav item → /notifications two-pane inbox
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { NavLink, useNavigate } from "react-router";
import { Popover, Dialog } from "radix-ui";
import {
  Archive,
  Bell,
  CheckCheck,
  CircleCheck,
  CircleX,
  Inbox,
  MessageCircleQuestion,
  Receipt,
  Reply,
  UserPlus,
  X,
  Circle,
  ExternalLink,
} from "lucide-react";
import { cn } from "~/lib/utils";
import type { NotificationData } from "~/lib/notification-types.prototype";

// ─── Knock headless feed ────────────────────────────────────────────────────

const KNOCK_API = "https://api.knock.app/v1";

export type KnockClientConfig = {
  userId: string;
  userToken: string;
  publicKey: string;
  feedChannelId: string;
};

export type FeedItem = {
  id: string;
  inserted_at: string;
  seen_at: string | null;
  read_at: string | null;
  archived_at: string | null;
  data: NotificationData;
};

type Status = "seen" | "read" | "unread" | "archived";

export type Feed = ReturnType<typeof useKnockFeed>;

export function useKnockFeed(cfg: KnockClientConfig | null) {
  const [items, setItems] = useState<FeedItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  const headers = useMemo(
    () =>
      cfg
        ? {
            Authorization: `Bearer ${cfg.publicKey}`,
            "X-Knock-User-Token": cfg.userToken,
            "Content-Type": "application/json",
          }
        : undefined,
    [cfg?.publicKey, cfg?.userToken]
  );

  const refresh = useCallback(async () => {
    if (!cfg || !headers) return;
    try {
      const res = await fetch(
        `${KNOCK_API}/users/${cfg.userId}/feeds/${cfg.feedChannelId}?page_size=50`,
        { headers }
      );
      if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
      const body = await res.json();
      setItems(body.entries);
      setError(null);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoaded(true);
    }
  }, [cfg?.userId, cfg?.feedChannelId, headers]);

  // Reset when the DevUI switches user; poll, and refetch on focus.
  useEffect(() => {
    setItems([]);
    setLoaded(false);
    refresh();
    const t = setInterval(refresh, 5000);
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(t);
      window.removeEventListener("focus", refresh);
    };
  }, [refresh]);

  const setStatus = useCallback(
    async (ids: string[], status: Status) => {
      if (!headers || ids.length === 0) return;
      const now = new Date().toISOString();
      setItems((prev) =>
        prev
          .map((i) => {
            if (!ids.includes(i.id)) return i;
            if (status === "seen") return { ...i, seen_at: i.seen_at ?? now };
            if (status === "read") return { ...i, seen_at: i.seen_at ?? now, read_at: i.read_at ?? now };
            if (status === "unread") return { ...i, read_at: null };
            return { ...i, archived_at: now };
          })
          .filter((i) => !i.archived_at)
      );
      await fetch(`${KNOCK_API}/messages/batch/${status}`, {
        method: "POST",
        headers,
        body: JSON.stringify({ message_ids: ids }),
      });
    },
    [headers]
  );

  return {
    enabled: !!cfg,
    loaded,
    error,
    items,
    unseenCount: items.filter((i) => !i.seen_at).length,
    unreadCount: items.filter((i) => !i.read_at).length,
    refresh,
    markSeen: (ids: string[]) => setStatus(ids, "seen"),
    markRead: (ids: string[]) => setStatus(ids, "read"),
    markUnread: (ids: string[]) => setStatus(ids, "unread"),
    archive: (ids: string[]) => setStatus(ids, "archived"),
  };
}

// ─── What a Notification says (shared copy; each variant lays it out) ───────

type Described = {
  icon: ReactNode;
  tone: string;
  title: ReactNode;
  meta: string;
  excerpt: string | null;
  cta: string;
  category: "Refunds" | "Team" | "Discussion";
};

function B({ children }: { children: ReactNode }) {
  return <span className="font-semibold text-foreground">{children}</span>;
}

export function describe(d: NotificationData): Described {
  switch (d.kind) {
    case "refund_request_raised":
      return {
        icon: <Receipt className="size-4" />,
        tone: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
        title: (
          <>
            <B>{d.actorName}</B> asked for a refund on <B>{d.courseTitle}</B>
          </>
        ),
        meta: `${d.purchaseKind} · ${d.amount}`,
        excerpt: d.reason,
        cta: "Review Refund Requests",
        category: "Refunds",
      };
    case "refund_request_decided":
      return {
        icon: d.outcome === "approved" ? <CircleCheck className="size-4" /> : <CircleX className="size-4" />,
        tone:
          d.outcome === "approved"
            ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
            : "bg-rose-500/15 text-rose-600 dark:text-rose-400",
        title: (
          <>
            Your Refund Request for <B>{d.courseTitle}</B> was <B>{d.outcome}</B>
          </>
        ),
        meta: d.lost ? `${d.actorName} · you lost ${d.lost}` : d.actorName,
        excerpt: d.decisionNote,
        cta: "Open course",
        category: "Refunds",
      };
    case "seat_claimed":
      return {
        icon: <UserPlus className="size-4" />,
        tone: "bg-sky-500/15 text-sky-600 dark:text-sky-400",
        title: (
          <>
            <B>{d.actorName}</B> claimed a Seat on <B>{d.courseTitle}</B>
          </>
        ),
        meta: `${d.seatsRemaining} Seats left`,
        excerpt: null,
        cta: "Open Team",
        category: "Team",
      };
    case "question_asked":
      return {
        icon: <MessageCircleQuestion className="size-4" />,
        tone: "bg-violet-500/15 text-violet-600 dark:text-violet-400",
        title: (
          <>
            <B>{d.actorName}</B> asked a Question on <B>{d.lessonTitle}</B>
          </>
        ),
        meta: d.courseTitle,
        excerpt: d.excerpt,
        cta: "Answer it",
        category: "Discussion",
      };
    case "reply_posted":
      return {
        icon: <Reply className="size-4" />,
        tone: "bg-violet-500/15 text-violet-600 dark:text-violet-400",
        title: (
          <>
            <B>{d.actorName}</B> replied to your Question on <B>{d.lessonTitle}</B>
          </>
        ),
        meta: d.courseTitle,
        excerpt: d.deleted ? "This Reply was deleted." : d.excerpt,
        cta: "View Reply",
        category: "Discussion",
      };
  }
}

function ago(iso: string) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

function FeedStatus({ feed }: { feed: Feed }) {
  if (!feed.enabled) return <Empty>Select a user in the DevUI panel.</Empty>;
  if (feed.error) return <Empty>Knock error: {feed.error}</Empty>;
  if (!feed.loaded) return <Empty>Loading…</Empty>;
  return null;
}

function Empty({ children }: { children: ReactNode }) {
  return <div className="px-4 py-10 text-center text-sm text-muted-foreground">{children}</div>;
}

function Badge({ n, className }: { n: number; className?: string }) {
  if (n === 0) return null;
  return (
    <span
      className={cn(
        "inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-600 px-1.5 text-[11px] font-semibold text-white",
        className
      )}
    >
      {n > 9 ? "9+" : n}
    </span>
  );
}

// ─── Variant A: bell popover in the sidebar header ──────────────────────────
// Badge counts UNSEEN. Opening the popover marks everything seen (badge clears)
// but rows stay bold/dotted until clicked. Click = mark read + navigate + close.

export function VariantABell({ feed }: { feed: Feed }) {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (next) feed.markSeen(feed.items.filter((i) => !i.seen_at).map((i) => i.id));
  }

  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Trigger asChild>
        <button
          title="Notifications"
          className="relative rounded-md p-1.5 text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
        >
          <Bell className="size-5" />
          <Badge n={feed.unseenCount} className="absolute -right-1.5 -top-1.5" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="right"
          align="start"
          sideOffset={12}
          className="z-50 w-96 overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-xl"
        >
          <div className="flex items-center justify-between border-b px-4 py-3">
            <span className="text-sm font-semibold">Notifications</span>
            <button
              className="text-xs text-muted-foreground hover:text-foreground disabled:opacity-40"
              disabled={feed.unreadCount === 0}
              onClick={() => feed.markRead(feed.items.filter((i) => !i.read_at).map((i) => i.id))}
            >
              Mark all as read
            </button>
          </div>
          <div className="max-h-[28rem] overflow-y-auto">
            <FeedStatus feed={feed} />
            {feed.loaded && feed.items.length === 0 && <Empty>You're all caught up.</Empty>}
            {feed.items.map((item) => {
              const d = describe(item.data);
              return (
                <button
                  key={item.id}
                  onClick={() => {
                    feed.markRead([item.id]);
                    setOpen(false);
                    navigate(item.data.url);
                  }}
                  className={cn(
                    "flex w-full gap-3 border-b px-4 py-3 text-left last:border-b-0 hover:bg-muted/60",
                    !item.read_at && "bg-primary/5"
                  )}
                >
                  <span className={cn("mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full", d.tone)}>
                    {d.icon}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={cn("block text-sm text-muted-foreground", !item.read_at && "text-foreground")}>
                      {d.title}
                    </span>
                    {d.excerpt && (
                      <span className="mt-0.5 block truncate text-xs text-muted-foreground">{d.excerpt}</span>
                    )}
                    <span className="mt-1 block text-xs text-muted-foreground/80">
                      {ago(item.inserted_at)} · {d.meta}
                    </span>
                  </span>
                  {!item.read_at && <span className="mt-2 size-2 shrink-0 rounded-full bg-primary" />}
                </button>
              );
            })}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

// ─── Variant B: sidebar nav item + right-hand slide-over drawer ─────────────
// Badge counts UNREAD (no separate "seen" idea). Tabs Unread / All, grouped by
// day, per-row hover actions (read/unread, archive). Click = read + navigate.

export function VariantBNavItem({ feed }: { feed: Feed }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"unread" | "all">("unread");
  const navigate = useNavigate();

  const shown = tab === "unread" ? feed.items.filter((i) => !i.read_at) : feed.items;
  const groups = groupByDay(shown);

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <button className="flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-sidebar-foreground/70 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground">
          <Inbox className="size-4" />
          <span className="flex-1 text-left">Notifications</span>
          <Badge n={feed.unreadCount} />
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/30" />
        <Dialog.Content className="fixed inset-y-0 right-0 z-50 flex w-[30rem] max-w-full flex-col border-l bg-background shadow-2xl">
          <div className="flex items-center gap-3 border-b px-5 py-4">
            <Dialog.Title className="flex-1 text-lg font-semibold">Notifications</Dialog.Title>
            <button
              className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
              disabled={feed.unreadCount === 0}
              onClick={() => feed.markRead(feed.items.filter((i) => !i.read_at).map((i) => i.id))}
            >
              <CheckCheck className="size-4" /> Mark all read
            </button>
            <Dialog.Close className="rounded-md p-1 text-muted-foreground hover:bg-muted">
              <X className="size-4" />
            </Dialog.Close>
          </div>
          <div className="flex gap-1 border-b px-5">
            {(["unread", "all"] as const).map((t) => (
              <button
                key={t}
                onClick={() => setTab(t)}
                className={cn(
                  "-mb-px border-b-2 px-3 py-2 text-sm capitalize",
                  tab === t ? "border-primary font-medium" : "border-transparent text-muted-foreground"
                )}
              >
                {t}
                {t === "unread" && feed.unreadCount > 0 && ` (${feed.unreadCount})`}
              </button>
            ))}
          </div>
          <div className="flex-1 overflow-y-auto">
            <FeedStatus feed={feed} />
            {feed.loaded && shown.length === 0 && (
              <Empty>{tab === "unread" ? "No unread Notifications." : "Nothing here yet."}</Empty>
            )}
            {groups.map(([label, rows]) => (
              <section key={label}>
                <h3 className="sticky top-0 bg-background/95 px-5 pb-1 pt-4 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  {label}
                </h3>
                {rows.map((item) => {
                  const d = describe(item.data);
                  return (
                    <div key={item.id} className="group relative flex gap-3 px-5 py-3 hover:bg-muted/50">
                      <span className={cn("mt-1 flex size-9 shrink-0 items-center justify-center rounded-lg", d.tone)}>
                        {d.icon}
                      </span>
                      <button
                        className="min-w-0 flex-1 text-left"
                        onClick={() => {
                          feed.markRead([item.id]);
                          setOpen(false);
                          navigate(item.data.url);
                        }}
                      >
                        <div className="flex items-baseline gap-2">
                          <span className={cn("flex-1 text-sm", item.read_at ? "text-muted-foreground" : "")}>
                            {d.title}
                          </span>
                          <span className="shrink-0 text-xs text-muted-foreground">{ago(item.inserted_at)}</span>
                        </div>
                        {d.excerpt && (
                          <p className="mt-1 line-clamp-2 rounded-md border-l-2 border-muted-foreground/30 pl-2 text-sm text-muted-foreground">
                            {d.excerpt}
                          </p>
                        )}
                        <div className="mt-1 text-xs text-muted-foreground">{d.meta}</div>
                      </button>
                      <div className="absolute right-4 top-2 hidden gap-1 rounded-md border bg-background p-0.5 shadow-sm group-hover:flex">
                        <button
                          title={item.read_at ? "Mark as unread" : "Mark as read"}
                          className="rounded p-1 text-muted-foreground hover:bg-muted"
                          onClick={() => (item.read_at ? feed.markUnread([item.id]) : feed.markRead([item.id]))}
                        >
                          <Circle className={cn("size-3.5", !item.read_at && "fill-primary text-primary")} />
                        </button>
                        <button
                          title="Archive"
                          className="rounded p-1 text-muted-foreground hover:bg-muted"
                          onClick={() => feed.archive([item.id])}
                        >
                          <Archive className="size-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </section>
            ))}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function groupByDay(items: FeedItem[]): [string, FeedItem[]][] {
  const today = new Date().toDateString();
  const yesterday = new Date(Date.now() - 86400000).toDateString();
  const out = new Map<string, FeedItem[]>();
  for (const i of items) {
    const d = new Date(i.inserted_at).toDateString();
    const label = d === today ? "Today" : d === yesterday ? "Yesterday" : "Earlier";
    out.set(label, [...(out.get(label) ?? []), i]);
  }
  return [...out];
}

// ─── Variant C: nav item → full /notifications page (two-pane inbox) ───────
// Sidebar shows only a dot when anything is unread. Visiting the page marks all
// seen. Clicking a row selects it (and marks it read); the right pane shows the
// whole Notification and a button that goes to the thing. Filter by category.

export function VariantCNavItem({ feed }: { feed: Feed }) {
  return (
    <NavLink
      to="/notifications"
      className={({ isActive }) =>
        cn(
          "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors",
          isActive
            ? "bg-sidebar-accent text-sidebar-accent-foreground"
            : "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
        )
      }
    >
      <Bell className="size-4" />
      <span className="flex-1">Notifications</span>
      {feed.unreadCount > 0 && <span className="size-2 rounded-full bg-rose-600" />}
    </NavLink>
  );
}

export function VariantCPage({ feed }: { feed: Feed }) {
  const [filter, setFilter] = useState<"All" | Described["category"]>("All");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    const unseen = feed.items.filter((i) => !i.seen_at).map((i) => i.id);
    if (unseen.length) feed.markSeen(unseen);
  }, [feed.items]);

  const shown = feed.items.filter((i) => filter === "All" || describe(i.data).category === filter);
  const selected = feed.items.find((i) => i.id === selectedId) ?? null;

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-4 border-b px-8 py-5">
        <h1 className="flex-1 text-2xl font-bold">Notifications</h1>
        <div className="flex gap-1 rounded-lg bg-muted p-1">
          {(["All", "Refunds", "Team", "Discussion"] as const).map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={cn(
                "rounded-md px-3 py-1 text-sm",
                filter === f ? "bg-background font-medium shadow-sm" : "text-muted-foreground"
              )}
            >
              {f}
            </button>
          ))}
        </div>
        <button
          className="text-sm text-muted-foreground hover:text-foreground disabled:opacity-40"
          disabled={feed.unreadCount === 0}
          onClick={() => feed.markRead(feed.items.filter((i) => !i.read_at).map((i) => i.id))}
        >
          Mark all read
        </button>
      </header>
      <div className="flex min-h-0 flex-1">
        <ul className="w-[26rem] shrink-0 overflow-y-auto border-r">
          <FeedStatus feed={feed} />
          {feed.loaded && shown.length === 0 && <Empty>Nothing here.</Empty>}
          {shown.map((item) => {
            const d = describe(item.data);
            return (
              <li key={item.id}>
                <button
                  onClick={() => {
                    setSelectedId(item.id);
                    if (!item.read_at) feed.markRead([item.id]);
                  }}
                  className={cn(
                    "flex w-full items-start gap-3 border-b px-5 py-4 text-left",
                    selectedId === item.id ? "bg-muted" : "hover:bg-muted/50"
                  )}
                >
                  <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", item.read_at ? "bg-transparent" : "bg-primary")} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 text-xs uppercase tracking-wider text-muted-foreground">
                      {d.category} <span className="ml-auto normal-case tracking-normal">{ago(item.inserted_at)}</span>
                    </span>
                    <span className={cn("mt-1 block text-sm", item.read_at && "text-muted-foreground")}>{d.title}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        <div className="flex-1 overflow-y-auto p-10">
          {selected ? (
            <NotificationDetail
              item={selected}
              onGo={() => navigate(selected.data.url)}
              onArchive={() => {
                feed.archive([selected.id]);
                setSelectedId(null);
              }}
            />
          ) : (
            <div className="flex h-full items-center justify-center text-muted-foreground">
              Select a Notification
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function NotificationDetail({ item, onGo, onArchive }: { item: FeedItem; onGo: () => void; onArchive: () => void }) {
  const d = describe(item.data);
  return (
    <article className="max-w-xl">
      <span className={cn("flex size-12 items-center justify-center rounded-xl [&_svg]:size-6", d.tone)}>{d.icon}</span>
      <h2 className="mt-5 text-xl">{d.title}</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        {new Date(item.inserted_at).toLocaleString()} · {d.meta}
      </p>
      {d.excerpt && (
        <blockquote className="mt-6 rounded-lg border bg-muted/40 p-4 text-sm leading-relaxed">{d.excerpt}</blockquote>
      )}
      <div className="mt-8 flex gap-3">
        <button
          onClick={onGo}
          className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
        >
          {d.cta} <ExternalLink className="size-4" />
        </button>
        <button
          onClick={onArchive}
          className="inline-flex items-center gap-2 rounded-md border px-4 py-2 text-sm hover:bg-muted"
        >
          <Archive className="size-4" /> Archive
        </button>
      </div>
    </article>
  );
}
