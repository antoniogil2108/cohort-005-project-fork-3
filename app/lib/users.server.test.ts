import { describe, it, expect, beforeEach, vi } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import {
  signUp,
  syncAllUsers,
  updateProfile,
  updateUserAsAdmin,
} from "./users.server";
import { fakeNotifications } from "./notifications.server";

type TestDb = ReturnType<typeof createTestDb>;

let db: TestDb;
let base: ReturnType<typeof seedBaseData>;
let notifications: ReturnType<typeof fakeNotifications>;

beforeEach(() => {
  db = createTestDb();
  base = seedBaseData(db);
  notifications = fakeNotifications();
});

function failSyncs() {
  vi.spyOn(console, "error").mockImplementation(() => {});
  notifications.syncUser = async () => {
    throw new Error("Knock is down");
  };
}

describe("signUp", () => {
  it("creates a Student and syncs them with default preferences", async () => {
    const { user, created } = await signUp(
      db,
      notifications,
      "Ada Lovelace",
      "ada@example.com"
    );

    expect(created).toBe(true);
    expect(user).toMatchObject({ name: "Ada Lovelace", role: "student" });
    expect(notifications.synced).toEqual([
      {
        id: user.id,
        name: "Ada Lovelace",
        email: "ada@example.com",
        avatarUrl: null,
      },
    ]);
    expect(notifications.preferences.get(user.id)).toMatchObject({
      enrollments: false,
      "discussion-replies": true,
    });
  });

  it("logs an existing user in without creating or syncing anyone", async () => {
    const { user, created } = await signUp(
      db,
      notifications,
      "Someone Else",
      base.user.email
    );

    expect(created).toBe(false);
    expect(user.id).toBe(base.user.id);
    expect(notifications.synced).toEqual([]);
  });

  it("still signs the user up when the sync fails", async () => {
    failSyncs();

    const { user, created } = await signUp(
      db,
      notifications,
      "Ada Lovelace",
      "ada@example.com"
    );

    expect(created).toBe(true);
    expect(user.name).toBe("Ada Lovelace");
  });
});

describe("updateProfile", () => {
  it("saves the name and bio and syncs the new name", async () => {
    const user = await updateProfile(
      db,
      notifications,
      base.user.id,
      "Grace Hopper",
      "Admiral"
    );

    expect(user).toMatchObject({ name: "Grace Hopper", bio: "Admiral" });
    expect(notifications.synced).toEqual([
      {
        id: base.user.id,
        name: "Grace Hopper",
        email: base.user.email,
        avatarUrl: base.user.avatarUrl,
      },
    ]);
  });

  it("doesn't sync when only the bio changes", async () => {
    await updateProfile(db, notifications, base.user.id, base.user.name, "New bio");

    expect(notifications.synced).toEqual([]);
  });

  it("still saves the profile when the sync fails", async () => {
    failSyncs();

    const user = await updateProfile(
      db,
      notifications,
      base.user.id,
      "Grace Hopper",
      null
    );

    expect(user.name).toBe("Grace Hopper");
  });
});

describe("updateUserAsAdmin", () => {
  it("saves the name and email and syncs them", async () => {
    const user = await updateUserAsAdmin(
      db,
      notifications,
      base.user.id,
      "Grace Hopper",
      "grace@example.com"
    );

    expect(user).toMatchObject({
      name: "Grace Hopper",
      email: "grace@example.com",
    });
    expect(notifications.synced).toEqual([
      {
        id: base.user.id,
        name: "Grace Hopper",
        email: "grace@example.com",
        avatarUrl: base.user.avatarUrl,
      },
    ]);
  });

  it("still saves the edit when the sync fails", async () => {
    failSyncs();

    const user = await updateUserAsAdmin(
      db,
      notifications,
      base.user.id,
      "Grace Hopper",
      "grace@example.com"
    );

    expect(user.email).toBe("grace@example.com");
  });
});

describe("syncAllUsers", () => {
  it("syncs every user, each starting with Enrollments off", async () => {
    const result = await syncAllUsers(db, notifications);

    expect(result).toEqual({ synced: 2, failed: [] });
    expect(notifications.synced.map((person) => person.id).sort()).toEqual(
      [base.user.id, base.instructor.id].sort()
    );
    for (const person of notifications.synced) {
      expect(notifications.preferences.get(person.id)?.enrollments).toBe(false);
    }
  });

  it("keeps going past a user whose sync fails, and reports them", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const syncUser = notifications.syncUser;
    notifications.syncUser = async (person) => {
      if (person.id === base.user.id) throw new Error("Knock is down");
      await syncUser(person);
    };

    const result = await syncAllUsers(db, notifications);

    expect(result).toEqual({ synced: 1, failed: [base.user.id] });
    expect(notifications.synced.map((person) => person.id)).toEqual([
      base.instructor.id,
    ]);
  });
});
