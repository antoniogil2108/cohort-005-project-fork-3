import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";
import { UserRole } from "~/db/schema";
import { buyCourse } from "./purchases.server";
import { claimSeat } from "./seat-claims.server";
import { findEnrollment } from "./enrollments.server";
import { fakeNotifications } from "./notifications.server";

type TestDb = ReturnType<typeof createTestDb>;

const NOW = new Date(2026, 9, 6, 12, 0, 0);

let db: TestDb;
let base: ReturnType<typeof seedBaseData>;
let notifications: ReturnType<typeof fakeNotifications>;

beforeEach(() => {
  db = createTestDb();
  base = seedBaseData(db);
  notifications = fakeNotifications();
});

describe("buyCourse", () => {
  it("enrolls the buyer of an Individual Purchase and tells the Instructor", async () => {
    const result = await buyCourse(
      db,
      notifications,
      base.user.id,
      base.course.id,
      { kind: "individual_purchase" },
      7900,
      "US",
      NOW
    );

    expect(findEnrollment(db, base.user.id, base.course.id)).toBeDefined();
    expect(result.purchase).toMatchObject({
      userId: base.user.id,
      courseId: base.course.id,
      amountPaid: 7900,
      country: "US",
    });
    expect(notifications.sent).toMatchObject([
      {
        kind: "enrollment-created",
        recipients: [{ id: base.instructor.id }],
        sender: { id: base.user.id },
        data: { courseId: base.course.id, courseTitle: "Test Course" },
      },
    ]);
  });

  it("gives a Team Licence's buyer Seats, not an Enrollment, and tells nobody", async () => {
    const result = await buyCourse(
      db,
      notifications,
      base.user.id,
      base.course.id,
      { kind: "team_licence", seats: 3 },
      3 * 7900,
      null,
      NOW
    );

    expect(result).toMatchObject({ kind: "team_licence" });
    expect(result.kind === "team_licence" && result.seats).toHaveLength(3);
    expect(findEnrollment(db, base.user.id, base.course.id)).toBeUndefined();
    expect(notifications.sent).toEqual([]);
  });

  it("makes the Team Licence's buyer its Team Admin, told when a Seat is claimed", async () => {
    const buyer = db
      .insert(schema.users)
      .values({ name: "Tess Admin", email: "tess@example.com", role: UserRole.Student })
      .returning()
      .get();
    const licence = await buyCourse(
      db,
      notifications,
      buyer.id,
      base.course.id,
      { kind: "team_licence", seats: 2 },
      2 * 7900,
      null,
      NOW
    );

    if (licence.kind !== "team_licence") throw new Error("Expected a Team Licence");

    await claimSeat(db, notifications, licence.seats[0].code, base.user.id, "", NOW);

    expect(
      notifications.sent.find((n) => n.kind === "seat-claimed")
    ).toMatchObject({
      recipients: [{ id: buyer.id }],
      data: { seatsLeft: 1 },
    });
  });
});
