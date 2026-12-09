import crypto from "crypto";
import { and, eq } from "drizzle-orm";
import {
  coupons,
  purchases,
  teamMembers,
  teams,
  TeamMemberRole,
} from "~/db/schema";
import {
  insertEnrollment,
  notifyEnrollment,
  type Enrollment,
} from "~/lib/enrollments.server";
import type { Notifications } from "~/lib/notifications.server";
import type { Db, Queryable } from "~/lib/refunds.server";

// ─── Purchases ───
// Buying a course. An Individual Purchase enrolls the buyer, and the course's
// Instructor is told once it commits. A Team Licence grants Seats instead,
// with the buyer as the Team Admin, and tells nobody: its Seats notify when
// they're claimed.
//
// Every function takes the database first and Notifications next, so tests
// can hand in an in-memory database and the fake. Uses positional parameters
// (project convention).

type Purchase = typeof purchases.$inferSelect;
type Seat = typeof coupons.$inferSelect;

export type PurchaseOrder =
  | { kind: "individual_purchase" }
  | { kind: "team_licence"; seats: number };

export type BuyCourseResult =
  | { kind: "individual_purchase"; purchase: Purchase; enrollment: Enrollment }
  | { kind: "team_licence"; purchase: Purchase; seats: Seat[] };

/**
 * Records a Purchase of a course and grants what it buys: an Enrollment for an
 * Individual Purchase, Seats for a Team Licence. Throws if the buyer of an
 * Individual Purchase is already enrolled.
 */
export async function buyCourse(
  db: Db,
  notifications: Notifications,
  buyerId: number,
  courseId: number,
  order: PurchaseOrder,
  amountPaid: number,
  country: string | null,
  now: Date
): Promise<BuyCourseResult> {
  if (order.kind === "team_licence") {
    return db.transaction((tx) => {
      const purchase = insertPurchase(tx, buyerId, courseId, amountPaid, country);
      const team = getOrCreateTeamForAdmin(tx, buyerId);
      const seats = createSeats(tx, team.id, courseId, purchase.id, order.seats);
      return { kind: "team_licence" as const, purchase, seats };
    });
  }

  const { purchase, enrollment } = db.transaction((tx) => ({
    purchase: insertPurchase(tx, buyerId, courseId, amountPaid, country),
    enrollment: insertEnrollment(tx, buyerId, courseId, now),
  }));
  await notifyEnrollment(db, notifications, enrollment);
  return { kind: "individual_purchase", purchase, enrollment };
}

function insertPurchase(
  db: Queryable,
  userId: number,
  courseId: number,
  amountPaid: number,
  country: string | null
) {
  return db
    .insert(purchases)
    .values({ userId, courseId, amountPaid, country })
    .returning()
    .get();
}

function getOrCreateTeamForAdmin(db: Queryable, userId: number) {
  const membership = db
    .select()
    .from(teamMembers)
    .where(
      and(
        eq(teamMembers.userId, userId),
        eq(teamMembers.role, TeamMemberRole.Admin)
      )
    )
    .get();
  const existing = membership
    ? db.select().from(teams).where(eq(teams.id, membership.teamId)).get()
    : undefined;
  if (existing) return existing;

  const team = db.insert(teams).values({}).returning().get();
  db.insert(teamMembers)
    .values({ teamId: team.id, userId, role: TeamMemberRole.Admin })
    .run();
  return team;
}

function createSeats(
  db: Queryable,
  teamId: number,
  courseId: number,
  purchaseId: number,
  count: number
): Seat[] {
  return Array.from({ length: count }, () =>
    db
      .insert(coupons)
      .values({
        teamId,
        courseId,
        code: crypto.randomBytes(12).toString("base64url"),
        purchaseId,
      })
      .returning()
      .get()
  );
}
