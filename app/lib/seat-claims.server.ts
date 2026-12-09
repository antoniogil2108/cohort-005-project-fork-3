import { and, eq, isNull } from "drizzle-orm";
import { coupons, courses, purchases } from "~/db/schema";
import {
  findEnrollment,
  insertEnrollment,
  notifyEnrollment,
  type Enrollment,
} from "~/lib/enrollments.server";
import type { Db } from "~/db";
import { getSeatAvailability } from "~/lib/refunds.server";
import { notifySafely, type Notifications } from "~/lib/notifications.server";
import { getNotificationPerson } from "~/lib/users.server";

// ─── Seat claiming ───
// A Student claiming a Seat on a Team Licence, which gives them an Enrollment.
// Once the claim commits, the Team Admin who bought the Team Licence is told.
//
// Every function takes the database first (and Notifications next, when it
// sends any), so tests can hand in an in-memory database and the fake. Uses
// positional parameters (project convention).

export const SEAT_ON_HOLD =
  "This seat can't be claimed right now. Ask the person who shared it with you.";
export const SEAT_REFUNDED =
  "This seat is no longer available. Ask the person who shared it with you.";

export type ClaimSeatResult =
  | { ok: true; enrollment: Enrollment }
  | { ok: false; error: string };

type Seat = typeof coupons.$inferSelect;

export function getSeatByCode(db: Db, code: string) {
  return db.select().from(coupons).where(eq(coupons.code, code)).get();
}

/**
 * Claims the Seat with this code for a Student and enrolls them on its course.
 * A Seat can only be claimed while it is available, by someone not already
 * enrolled, from the country the Team Licence was bought in.
 */
export async function claimSeat(
  db: Db,
  notifications: Notifications,
  code: string,
  userId: number,
  userCountry: string,
  now: Date
): Promise<ClaimSeatResult> {
  const seat = getSeatByCode(db, code);
  if (!seat) {
    return { ok: false, error: "Seat not found" };
  }

  if (seat.redeemedByUserId !== null) {
    return { ok: false, error: "This Seat has already been claimed" };
  }

  const availability = getSeatAvailability(db, seat);
  if (availability === "on_hold") {
    return { ok: false, error: SEAT_ON_HOLD };
  }
  if (availability === "refunded") {
    return { ok: false, error: SEAT_REFUNDED };
  }

  if (findEnrollment(db, userId, seat.courseId)) {
    return { ok: false, error: "You are already enrolled in this course" };
  }

  const purchase = db
    .select()
    .from(purchases)
    .where(eq(purchases.id, seat.purchaseId))
    .get();

  if (purchase?.country && purchase.country !== userCountry) {
    return {
      ok: false,
      error:
        "This Seat can only be claimed from the country the Team Licence was bought in",
    };
  }

  const enrollment = db.transaction((tx) => {
    tx.update(coupons)
      .set({ redeemedByUserId: userId, redeemedAt: now.toISOString() })
      .where(eq(coupons.id, seat.id))
      .run();

    return insertEnrollment(tx, userId, seat.courseId, now);
  });

  await notifySeatClaimed(db, notifications, seat, userId);
  await notifyEnrollment(db, notifications, enrollment);

  return { ok: true, enrollment };
}

/**
 * Tells the Team Admin who bought the Team Licence that a Student claimed one
 * of its Seats, and how many are left. Call it once the claim has committed.
 */
async function notifySeatClaimed(
  db: Db,
  notifications: Notifications,
  seat: Seat,
  studentId: number
) {
  const licence = db
    .select({ buyerId: purchases.userId, courseTitle: courses.title })
    .from(purchases)
    .innerJoin(courses, eq(purchases.courseId, courses.id))
    .where(eq(purchases.id, seat.purchaseId))
    .get();
  // Nobody is told about their own action: a Team Admin claiming a Seat on
  // their own Team Licence already knows.
  if (!licence || licence.buyerId === studentId) return;

  const teamAdmin = getNotificationPerson(db, licence.buyerId);
  const student = getNotificationPerson(db, studentId);
  if (!teamAdmin || !student) return;

  await notifySafely(notifications, {
    kind: "seat-claimed",
    recipients: [teamAdmin],
    sender: student,
    data: {
      purchaseId: seat.purchaseId,
      courseTitle: licence.courseTitle,
      seatsLeft: countUnclaimedSeats(db, seat.purchaseId),
    },
    idempotencyKey: `seat-claimed:${seat.id}`,
  });
}

/** Seats on a Team Licence that are neither claimed nor refunded. */
function countUnclaimedSeats(db: Db, purchaseId: number) {
  return db
    .select({ id: coupons.id })
    .from(coupons)
    .where(
      and(
        eq(coupons.purchaseId, purchaseId),
        isNull(coupons.redeemedAt),
        isNull(coupons.refundedAt)
      )
    )
    .all().length;
}
