import { describe, expect, it } from "vitest";
import type { FeedNotification } from "./notification-feed";
import {
  emptyFeedState,
  withPage,
  withAllRead,
  withAllSeen,
  withRead,
  withReceived,
  type FeedState,
} from "./notification-feed-state";

const NOW = "2026-12-08T12:00:00.000Z";

function reply(
  id: string,
  insertedAt: string,
  overrides: Partial<Pick<FeedNotification, "seenAt" | "readAt">> = {}
): FeedNotification {
  return {
    id,
    kind: "discussion-reply",
    data: {
      commentId: 7,
      questionId: 3,
      courseSlug: "intro",
      lessonId: 12,
      lessonTitle: "Variables",
      snippet: "Good question!",
    },
    sender: { name: "Ada", avatarUrl: null },
    insertedAt,
    seenAt: null,
    readAt: null,
    ...overrides,
  };
}

describe("withPage", () => {
  it("appends an older page after the loaded ones and keeps its cursor", () => {
    const first = withPage(emptyFeedState, {
      notifications: [reply("b", "2026-12-08T10:00:00Z")],
      nextCursor: "cursor-1",
    });
    const second = withPage(first, {
      notifications: [reply("a", "2026-12-07T10:00:00Z")],
      nextCursor: null,
    });

    expect(first.nextCursor).toBe("cursor-1");
    expect(second.notifications.map((n) => n.id)).toEqual(["b", "a"]);
    expect(second.nextCursor).toBeNull();
    expect(second.loadedFirstPage).toBe(true);
  });
});

function loaded(
  notifications: FeedNotification[],
  counts: FeedState["counts"]
): FeedState {
  return {
    ...withPage(emptyFeedState, { notifications, nextCursor: "more" }),
    counts,
  };
}

describe("withReceived", () => {
  it("puts a live Notification on top and takes the vendor's counts, keeping the cursor", () => {
    const state = loaded([reply("a", "2026-12-07T10:00:00Z")], {
      unseen: 0,
      unread: 1,
    });

    const next = withReceived(state, {
      received: [reply("b", "2026-12-08T10:00:00Z")],
      counts: { unseen: 1, unread: 2 },
    });

    expect(next.notifications.map((n) => n.id)).toEqual(["b", "a"]);
    expect(next.counts).toEqual({ unseen: 1, unread: 2 });
    expect(next.nextCursor).toBe("more");
  });
});

describe("withRead", () => {
  it("marks one row read and takes it off the unread count", () => {
    const state = loaded(
      [reply("b", "2026-12-08T10:00:00Z"), reply("a", "2026-12-07T10:00:00Z")],
      { unseen: 0, unread: 5 }
    );

    const next = withRead(state, ["a"], NOW);

    expect(next.notifications.map((n) => [n.id, n.readAt])).toEqual([
      ["b", null],
      ["a", NOW],
    ]);
    expect(next.counts).toEqual({ unseen: 0, unread: 4 });
  });

  it("leaves a row that was already read alone", () => {
    const state = loaded(
      [reply("a", "2026-12-07T10:00:00Z", { readAt: "2026-12-07T11:00:00Z" })],
      { unseen: 0, unread: 2 }
    );

    const next = withRead(state, ["a"], NOW);

    expect(next.notifications[0].readAt).toBe("2026-12-07T11:00:00Z");
    expect(next.counts.unread).toBe(2);
  });
});

describe("withAllSeen", () => {
  it("clears the badge for every Notification, loaded or not, and leaves rows unread", () => {
    const state = loaded([reply("a", "2026-12-07T10:00:00Z")], {
      unseen: 30,
      unread: 30,
    });

    const next = withAllSeen(state, NOW);

    expect(next.counts).toEqual({ unseen: 0, unread: 30 });
    expect(next.notifications[0]).toMatchObject({ seenAt: NOW, readAt: null });
  });
});

describe("withAllRead", () => {
  it("marks every Notification read, loaded or not", () => {
    const earlier = "2026-12-07T11:00:00Z";
    const state = loaded(
      [
        reply("b", "2026-12-08T10:00:00Z"),
        reply("a", "2026-12-07T10:00:00Z", { readAt: earlier }),
      ],
      { unseen: 3, unread: 30 }
    );

    const next = withAllRead(state, NOW);

    expect(next.counts).toEqual({ unseen: 3, unread: 0 });
    expect(next.notifications.map((n) => n.readAt)).toEqual([NOW, earlier]);
  });
});
