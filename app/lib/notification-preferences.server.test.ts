import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";
import { TeamMemberRole, UserRole } from "~/db/schema";
import {
  getNotificationSettings,
  setNotificationPreference,
  visibleNotificationCategories,
} from "./notification-preferences.server";
import { fakeNotifications } from "./notifications.server";

type TestDb = ReturnType<typeof createTestDb>;

let db: TestDb;
let base: ReturnType<typeof seedBaseData>;

beforeEach(() => {
  db = createTestDb();
  base = seedBaseData(db);
});

describe("visibleNotificationCategories", () => {
  it("shows a plain Student only Discussion Replies", () => {
    expect(visibleNotificationCategories(db, base.user.id)).toEqual([
      "discussion-replies",
    ]);
  });

  it("adds Refund Request updates for someone with a Purchase", () => {
    db.insert(schema.purchases)
      .values({ userId: base.user.id, courseId: base.course.id, amountPaid: 4900 })
      .run();

    expect(visibleNotificationCategories(db, base.user.id)).toEqual([
      "refund-request-updates",
      "discussion-replies",
    ]);
  });

  it("adds Enrollments and Discussion Questions for an Instructor", () => {
    expect(visibleNotificationCategories(db, base.instructor.id)).toEqual([
      "enrollments",
      "discussion-questions",
      "discussion-replies",
    ]);
  });

  it("adds Open Refund Requests for a Platform Admin", () => {
    const admin = db
      .insert(schema.users)
      .values({ name: "Pat Admin", email: "pat@example.com", role: UserRole.Admin })
      .returning()
      .get();

    expect(visibleNotificationCategories(db, admin.id)).toEqual([
      "open-refund-requests",
      "discussion-replies",
    ]);
  });

  it("adds Seat claims for the Team Admin of a Team Licence", () => {
    const teamAdmin = addUser("Tess Admin", "tess@example.com");
    const team = buyTeamLicence(teamAdmin.id);
    db.insert(schema.teamMembers)
      .values({ teamId: team.id, userId: teamAdmin.id, role: TeamMemberRole.Admin })
      .run();

    expect(visibleNotificationCategories(db, teamAdmin.id)).toEqual([
      "refund-request-updates",
      "seat-claims",
      "discussion-replies",
    ]);
  });

  it("doesn't show Seat claims to a team member who isn't its admin", () => {
    const buyer = addUser("Tess Admin", "tess@example.com");
    const team = buyTeamLicence(buyer.id);
    db.insert(schema.teamMembers)
      .values({ teamId: team.id, userId: base.user.id, role: TeamMemberRole.Member })
      .run();

    expect(visibleNotificationCategories(db, base.user.id)).toEqual([
      "discussion-replies",
    ]);
  });
});

describe("setNotificationPreference", () => {
  let notifications: ReturnType<typeof fakeNotifications>;

  beforeEach(async () => {
    notifications = fakeNotifications();
    await notifications.syncUser({
      id: base.instructor.id,
      name: base.instructor.name,
      email: base.instructor.email,
      avatarUrl: null,
    });
  });

  it("changes one category and leaves the others as they were", async () => {
    await setNotificationPreference(
      db,
      notifications,
      base.instructor.id,
      "discussion-questions",
      false
    );

    const result = await setNotificationPreference(
      db,
      notifications,
      base.instructor.id,
      "enrollments",
      true
    );

    expect(result).toEqual({ ok: true });
    expect(await notifications.getPreferences(base.instructor.id)).toEqual({
      "refund-request-updates": true,
      "open-refund-requests": true,
      "seat-claims": true,
      enrollments: true,
      "discussion-questions": false,
      "discussion-replies": true,
    });
  });

  it("won't change a category whose switch is hidden, so it keeps its default", async () => {
    const result = await setNotificationPreference(
      db,
      notifications,
      base.user.id,
      "enrollments",
      true
    );

    expect(result).toMatchObject({ ok: false });
    expect((await notifications.getPreferences(base.user.id)).enrollments).toBe(
      false
    );
  });
});

describe("getNotificationSettings", () => {
  it("gives each visible switch with whether it's on, defaults included", async () => {
    const notifications = fakeNotifications();
    await notifications.setPreference(
      base.instructor.id,
      "discussion-questions",
      "feed",
      false
    );

    expect(
      await getNotificationSettings(db, notifications, base.instructor.id)
    ).toEqual([
      { category: "enrollments", enabled: false },
      { category: "discussion-questions", enabled: false },
      { category: "discussion-replies", enabled: true },
    ]);
  });
});

function addUser(name: string, email: string) {
  return db
    .insert(schema.users)
    .values({ name, email, role: UserRole.Student })
    .returning()
    .get();
}

function buyTeamLicence(buyerId: number) {
  const team = db.insert(schema.teams).values({}).returning().get();
  const purchase = db
    .insert(schema.purchases)
    .values({ userId: buyerId, courseId: base.course.id, amountPaid: 15800 })
    .returning()
    .get();
  db.insert(schema.coupons)
    .values({
      teamId: team.id,
      courseId: base.course.id,
      code: `SEAT-${purchase.id}`,
      purchaseId: purchase.id,
    })
    .run();
  return team;
}
