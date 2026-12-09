import { describe, it, expect, beforeEach } from "vitest";
import type Knock from "@knocklabs/node";
import { knockNotifications } from "./knock-notifications.server";
import type { Notifications } from "./notifications.server";

// A stand-in for Knock's users API, behaving as Knock Development does: an
// identified user with no preferences has a `default` set with null
// categories, and setting preferences replaces the whole set (categories and
// workflows alike).

type Categories = Record<string, { channel_types: Record<string, boolean> }>;

let identities: Map<string, Record<string, unknown>>;
let preferenceSets: Map<string, Categories>;
let workflowSets: Map<string, Record<string, boolean>>;
let setCalls: number;
let notifications: Notifications;

const config = {
  secretKey: "sk_test",
  publicKey: "pk_test",
  signingKey: "signing",
  feedChannelId: "feed-channel",
};

beforeEach(() => {
  identities = new Map();
  preferenceSets = new Map();
  workflowSets = new Map();
  setCalls = 0;

  const users = {
    async update(id: string, body: Record<string, unknown>) {
      identities.set(id, { ...identities.get(id), ...body });
      return { id, ...identities.get(id) };
    },
    async getPreferences(id: string, setId: string) {
      if (!identities.has(id)) {
        throw Object.assign(new Error("Not found"), { status: 404 });
      }
      return {
        id: setId,
        categories: preferenceSets.get(id) ?? null,
        workflows: workflowSets.get(id) ?? null,
      };
    },
    async setPreferences(
      id: string,
      _setId: string,
      body: { categories: Categories; workflows?: Record<string, boolean> | null }
    ) {
      setCalls++;
      preferenceSets.set(id, body.categories);
      if (body.workflows) workflowSets.set(id, body.workflows);
      else workflowSets.delete(id);
      return { id: "default", categories: body.categories };
    },
  };

  notifications = knockNotifications(config, { users } as unknown as Knock);
});

const ada = {
  id: 7,
  name: "Ada Lovelace",
  email: "ada@example.com",
  avatarUrl: "https://example.com/ada.png",
};

describe("Knock syncUser", () => {
  it("upserts the user's name, email and avatar under their Cadence id", async () => {
    await notifications.syncUser(ada);

    expect(identities.get("7")).toEqual({
      name: "Ada Lovelace",
      email: "ada@example.com",
      avatar: "https://example.com/ada.png",
    });
  });

  it("writes the feed defaults for all six categories, with Enrollments off", async () => {
    await notifications.syncUser(ada);

    const on = { channel_types: { in_app_feed: true } };
    expect(preferenceSets.get("7")).toEqual({
      "refund-request-updates": on,
      "open-refund-requests": on,
      "seat-claims": on,
      enrollments: { channel_types: { in_app_feed: false } },
      "discussion-questions": on,
      "discussion-replies": on,
    });
  });

  it("writes the defaults when the user only has categories Cadence doesn't use", async () => {
    identities.set("7", { name: "Ada" });
    preferenceSets.set("7", {
      enrollment: { channel_types: { in_app_feed: false } },
    });

    await notifications.syncUser(ada);

    expect(preferenceSets.get("7")?.enrollments).toEqual({
      channel_types: { in_app_feed: false },
    });
    expect(preferenceSets.get("7")?.["discussion-replies"]).toEqual({
      channel_types: { in_app_feed: true },
    });
  });

  it("leaves preferences alone when the user already has some", async () => {
    identities.set("7", { name: "Ada" });
    const chosen = { enrollments: { channel_types: { in_app_feed: true } } };
    preferenceSets.set("7", chosen);

    await notifications.syncUser({ ...ada, name: "Ada King" });

    expect(setCalls).toBe(0);
    expect(preferenceSets.get("7")).toEqual(chosen);
    expect(identities.get("7")?.name).toBe("Ada King");
  });
});

describe("Knock preferences", () => {
  const feed = (on: boolean) => ({ channel_types: { in_app_feed: on } });

  it("reads each category's feed preference, with defaults for the missing ones", async () => {
    identities.set("7", { name: "Ada" });
    preferenceSets.set("7", {
      "discussion-replies": feed(false),
      "seat-claims": { channel_types: { email: true } },
    });

    expect(await notifications.getPreferences(7)).toEqual({
      "refund-request-updates": true,
      "open-refund-requests": true,
      "seat-claims": true,
      enrollments: false,
      "discussion-questions": true,
      "discussion-replies": false,
    });
  });

  it("reads the defaults for a user Knock doesn't know yet", async () => {
    expect((await notifications.getPreferences(7)).enrollments).toBe(false);
  });

  it("changes one category by merging it into the set, which Knock replaces whole", async () => {
    identities.set("7", { name: "Ada" });
    preferenceSets.set("7", {
      enrollments: feed(false),
      "discussion-replies": feed(false),
      "seat-claims": { channel_types: { in_app_feed: true, email: false } },
      legacy: feed(false),
    });
    workflowSets.set("7", { "some-workflow": false });

    await notifications.setPreference(7, "seat-claims", "feed", false);

    expect(preferenceSets.get("7")).toEqual({
      "refund-request-updates": feed(true),
      "open-refund-requests": feed(true),
      "seat-claims": { channel_types: { in_app_feed: false, email: false } },
      enrollments: feed(false),
      "discussion-questions": feed(true),
      "discussion-replies": feed(false),
      legacy: feed(false),
    });
    expect(workflowSets.get("7")).toEqual({ "some-workflow": false });
  });
});
