import { beforeEach, describe, expect, it, vi } from "vitest";

// A stand-in for Knock's browser SDK: the adapter's boundary with the vendor.
const knockFeed = vi.hoisted(() => ({
  listenForUpdates: vi.fn(),
  markAllAsSeen: vi.fn(async () => undefined),
  markAllAsRead: vi.fn(async () => undefined),
  on: vi.fn(),
  off: vi.fn(),
  dispose: vi.fn(),
}));
const knockMessages = vi.hoisted(() => ({
  batchUpdateStatuses: vi.fn(async () => []),
}));

vi.mock("@knocklabs/client", () => ({
  default: class {
    feeds = { initialize: () => knockFeed };
    messages = knockMessages;
    authenticate() {}
    teardown() {}
  },
}));

import { knockNotificationFeed } from "./knock-notification-feed.client";

function openFeed() {
  return knockNotificationFeed({
    userId: 1,
    userToken: "token",
    publicKey: "pk_test",
    channelId: "channel",
  });
}

describe("knockNotificationFeed", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("marks the given Notifications read", async () => {
    await openFeed().markRead(["msg_1", "msg_2"]);

    expect(knockMessages.batchUpdateStatuses).toHaveBeenCalledWith(
      ["msg_1", "msg_2"],
      "read"
    );
  });

  it("sends nothing when there are no Notifications to mark read", async () => {
    await openFeed().markRead([]);

    expect(knockMessages.batchUpdateStatuses).not.toHaveBeenCalled();
  });

  it("marks all seen and all read across the whole channel", async () => {
    const feed = openFeed();

    await feed.markAllSeen();
    await feed.markAllRead();

    expect(knockFeed.markAllAsSeen).toHaveBeenCalledOnce();
    expect(knockFeed.markAllAsRead).toHaveBeenCalledOnce();
  });
});
