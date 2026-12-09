import { describe, it, expect, beforeEach, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";
import { RefundStatus, UserRole } from "~/db/schema";
import { claimSeat } from "./seat-claims.server";
import { fakeNotifications } from "./notifications.server";

type TestDb = ReturnType<typeof createTestDb>;

const NOW = new Date(2026, 9, 6, 12, 0, 0);

let db: TestDb;
let base: ReturnType<typeof seedBaseData>;
let teamAdmin: typeof schema.users.$inferSelect;
let notifications: ReturnType<typeof fakeNotifications>;

beforeEach(() => {
  db = createTestDb();
  base = seedBaseData(db);
  notifications = fakeNotifications();
  teamAdmin = db
    .insert(schema.users)
    .values({ name: "Tess Admin", email: "tess@example.com", role: UserRole.Student })
    .returning()
    .get();
});

function buyTeamLicence(seats: number, country: string | null = null) {
  const team = db.insert(schema.teams).values({}).returning().get();
  const purchase = db
    .insert(schema.purchases)
    .values({
      userId: teamAdmin.id,
      courseId: base.course.id,
      amountPaid: 7900 * seats,
      country,
    })
    .returning()
    .get();
  const codes = Array.from({ length: seats }, (_, i) => {
    const code = `SEAT-${purchase.id}-${i}`;
    db.insert(schema.coupons)
      .values({ teamId: team.id, courseId: base.course.id, code, purchaseId: purchase.id })
      .run();
    return code;
  });
  return { purchase, codes };
}

describe("claimSeat", () => {
  it("claims an available Seat and enrolls the Student", async () => {
    const { codes } = buyTeamLicence(2);

    const result = await claimSeat(db, notifications, codes[0], base.user.id, "", NOW);

    expect(result).toMatchObject({
      ok: true,
      enrollment: {
        userId: base.user.id,
        courseId: base.course.id,
        enrolledAt: NOW.toISOString(),
      },
    });
  });

  it("won't let the same Seat be claimed twice", async () => {
    const { codes } = buyTeamLicence(2);
    const other = db
      .insert(schema.users)
      .values({ name: "Sam", email: "sam@example.com", role: UserRole.Student })
      .returning()
      .get();
    await claimSeat(db, notifications, codes[0], base.user.id, "", NOW);

    expect(await claimSeat(db, notifications, codes[0], other.id, "", NOW)).toEqual({
      ok: false,
      error: "This Seat has already been claimed",
    });
  });

  it("won't give a second Enrollment on the same course", async () => {
    const { codes } = buyTeamLicence(2);
    await claimSeat(db, notifications, codes[0], base.user.id, "", NOW);

    expect(await claimSeat(db, notifications, codes[1], base.user.id, "", NOW)).toEqual({
      ok: false,
      error: "You are already enrolled in this course",
    });
    // The second Seat stays unclaimed for someone else.
    const other = db
      .insert(schema.users)
      .values({ name: "Sam", email: "sam@example.com", role: UserRole.Student })
      .returning()
      .get();
    expect((await claimSeat(db, notifications, codes[1], other.id, "", NOW)).ok).toBe(true);
  });

  it("puts Seats on hold while the Team Licence has an Open Refund Request", async () => {
    const { purchase, codes } = buyTeamLicence(2);
    db.insert(schema.refunds)
      .values({
        purchaseId: purchase.id,
        reason: "Changed our plans",
        status: RefundStatus.Open,
      })
      .run();

    expect(await claimSeat(db, notifications, codes[0], base.user.id, "", NOW)).toEqual({
      ok: false,
      error:
        "This seat can't be claimed right now. Ask the person who shared it with you.",
    });
  });

  it("won't claim a refunded Seat", async () => {
    const { codes } = buyTeamLicence(1);
    db.update(schema.coupons)
      .set({ refundedAt: NOW.toISOString() })
      .run();

    expect(await claimSeat(db, notifications, codes[0], base.user.id, "", NOW)).toEqual({
      ok: false,
      error:
        "This seat is no longer available. Ask the person who shared it with you.",
    });
  });

  it("only claims from the country the Team Licence was bought in", async () => {
    const { codes } = buyTeamLicence(1, "BR");

    expect(await claimSeat(db, notifications, codes[0], base.user.id, "US", NOW)).toEqual({
      ok: false,
      error:
        "This Seat can only be claimed from the country the Team Licence was bought in",
    });
    expect((await claimSeat(db, notifications, codes[0], base.user.id, "BR", NOW)).ok).toBe(true);
  });

  it("rejects a code that isn't a Seat", async () => {
    expect(await claimSeat(db, notifications, "NOPE", base.user.id, "", NOW)).toEqual({
      ok: false,
      error: "Seat not found",
    });
  });
});

describe("Seat claim Notifications", () => {
  it("tells the Team Admin who claimed a Seat on which course, and how many are left", async () => {
    const { purchase, codes } = buyTeamLicence(3);
    await claimSeat(db, notifications, codes[0], base.user.id, "", NOW);

    expect(
      notifications.sent.filter((n) => n.kind === "seat-claimed")
    ).toEqual([
      {
        kind: "seat-claimed",
        recipients: [
          {
            id: teamAdmin.id,
            name: "Tess Admin",
            email: "tess@example.com",
            avatarUrl: null,
          },
        ],
        sender: {
          id: base.user.id,
          name: base.user.name,
          email: base.user.email,
          avatarUrl: base.user.avatarUrl,
        },
        data: {
          purchaseId: purchase.id,
          courseTitle: base.course.title,
          seatsLeft: 2,
        },
        idempotencyKey: expect.stringMatching(/^seat-claimed:[0-9]+$/),
      },
    ]);
  });

  it("counts down the Seats left with each claim, to none", async () => {
    const { codes } = buyTeamLicence(2);
    const other = db
      .insert(schema.users)
      .values({ name: "Sam", email: "sam@example.com", role: UserRole.Student })
      .returning()
      .get();

    await claimSeat(db, notifications, codes[0], base.user.id, "", NOW);
    await claimSeat(db, notifications, codes[1], other.id, "", NOW);

    const claims = notifications.sent.filter((n) => n.kind === "seat-claimed");
    expect(claims.map((n) => n.data)).toMatchObject([
      { seatsLeft: 1 },
      { seatsLeft: 0 },
    ]);
    expect(new Set(claims.map((n) => n.idempotencyKey)).size).toBe(2);
  });

  it("doesn't count a refunded Seat as left", async () => {
    const { codes } = buyTeamLicence(3);
    db.update(schema.coupons)
      .set({ refundedAt: NOW.toISOString() })
      .where(eq(schema.coupons.code, codes[2]))
      .run();

    await claimSeat(db, notifications, codes[0], base.user.id, "", NOW);

    expect(
      notifications.sent.find((n) => n.kind === "seat-claimed")?.data
    ).toMatchObject({ seatsLeft: 1 });
  });

  it("doesn't tell the Team Admin about a Seat they claimed themselves", async () => {
    const { codes } = buyTeamLicence(2);

    const result = await claimSeat(db, notifications, codes[0], teamAdmin.id, "", NOW);

    expect(result.ok).toBe(true);
    expect(notifications.sent.map((n) => n.kind)).toEqual(["enrollment-created"]);
  });

  it("tells the course's Instructor about the Student's new Enrollment", async () => {
    const { codes } = buyTeamLicence(2);

    const result = await claimSeat(db, notifications, codes[0], base.user.id, "", NOW);

    expect(
      notifications.sent.filter((n) => n.kind === "enrollment-created")
    ).toEqual([
      {
        kind: "enrollment-created",
        recipients: [
          {
            id: base.instructor.id,
            name: base.instructor.name,
            email: base.instructor.email,
            avatarUrl: base.instructor.avatarUrl,
          },
        ],
        sender: {
          id: base.user.id,
          name: base.user.name,
          email: base.user.email,
          avatarUrl: base.user.avatarUrl,
        },
        data: {
          enrollmentId: result.ok ? result.enrollment.id : -1,
          courseId: base.course.id,
          courseTitle: base.course.title,
        },
        idempotencyKey: `enrollment-created:${result.ok ? result.enrollment.id : -1}`,
      },
    ]);
  });

  it("notifies nobody when the claim is refused", async () => {
    const { codes } = buyTeamLicence(1, "BR");

    await claimSeat(db, notifications, codes[0], base.user.id, "US", NOW);

    expect(notifications.sent).toEqual([]);
  });

  it("still claims the Seat when sending Notifications fails", async () => {
    const { codes } = buyTeamLicence(1);
    notifications.notify = async () => {
      throw new Error("Knock is down");
    };
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await claimSeat(db, notifications, codes[0], base.user.id, "", NOW);

    expect(result.ok).toBe(true);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});
