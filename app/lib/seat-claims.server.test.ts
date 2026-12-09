import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";
import { RefundStatus, UserRole } from "~/db/schema";
import { claimSeat } from "./seat-claims.server";

type TestDb = ReturnType<typeof createTestDb>;

const NOW = new Date(2026, 9, 6, 12, 0, 0);

let db: TestDb;
let base: ReturnType<typeof seedBaseData>;
let teamAdmin: typeof schema.users.$inferSelect;

beforeEach(() => {
  db = createTestDb();
  base = seedBaseData(db);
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
  it("claims an available Seat and enrolls the Student", () => {
    const { codes } = buyTeamLicence(2);

    const result = claimSeat(db, codes[0], base.user.id, "", NOW);

    expect(result).toMatchObject({
      ok: true,
      enrollment: {
        userId: base.user.id,
        courseId: base.course.id,
        enrolledAt: NOW.toISOString(),
      },
    });
  });

  it("won't let the same Seat be claimed twice", () => {
    const { codes } = buyTeamLicence(2);
    const other = db
      .insert(schema.users)
      .values({ name: "Sam", email: "sam@example.com", role: UserRole.Student })
      .returning()
      .get();
    claimSeat(db, codes[0], base.user.id, "", NOW);

    expect(claimSeat(db, codes[0], other.id, "", NOW)).toEqual({
      ok: false,
      error: "Coupon has already been redeemed",
    });
  });

  it("won't give a second Enrollment on the same course", () => {
    const { codes } = buyTeamLicence(2);
    claimSeat(db, codes[0], base.user.id, "", NOW);

    expect(claimSeat(db, codes[1], base.user.id, "", NOW)).toEqual({
      ok: false,
      error: "You are already enrolled in this course",
    });
    // The second Seat stays unclaimed for someone else.
    const other = db
      .insert(schema.users)
      .values({ name: "Sam", email: "sam@example.com", role: UserRole.Student })
      .returning()
      .get();
    expect(claimSeat(db, codes[1], other.id, "", NOW).ok).toBe(true);
  });

  it("puts Seats on hold while the Team Licence has an Open Refund Request", () => {
    const { purchase, codes } = buyTeamLicence(2);
    db.insert(schema.refunds)
      .values({
        purchaseId: purchase.id,
        reason: "Changed our plans",
        status: RefundStatus.Open,
      })
      .run();

    expect(claimSeat(db, codes[0], base.user.id, "", NOW)).toEqual({
      ok: false,
      error:
        "This seat can't be claimed right now. Ask the person who shared it with you.",
    });
  });

  it("won't claim a refunded Seat", () => {
    const { codes } = buyTeamLicence(1);
    db.update(schema.coupons)
      .set({ refundedAt: NOW.toISOString() })
      .run();

    expect(claimSeat(db, codes[0], base.user.id, "", NOW)).toEqual({
      ok: false,
      error:
        "This seat is no longer available. Ask the person who shared it with you.",
    });
  });

  it("only claims from the country the Team Licence was bought in", () => {
    const { codes } = buyTeamLicence(1, "BR");

    expect(claimSeat(db, codes[0], base.user.id, "US", NOW)).toEqual({
      ok: false,
      error:
        "This coupon can only be redeemed from the same country as the purchaser",
    });
    expect(claimSeat(db, codes[0], base.user.id, "BR", NOW).ok).toBe(true);
  });

  it("rejects a code that isn't a Seat", () => {
    expect(claimSeat(db, "NOPE", base.user.id, "", NOW)).toEqual({
      ok: false,
      error: "Coupon not found",
    });
  });
});
