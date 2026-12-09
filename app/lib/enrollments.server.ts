import { and, eq } from "drizzle-orm";
import { courses, enrollments, users } from "~/db/schema";
import type { Db, Queryable } from "~/lib/refunds.server";
import {
  notifySafely,
  type NotificationPerson,
  type Notifications,
} from "~/lib/notifications.server";

// ─── Enrollment ───
// Giving a Student their Enrollment on a course, from an Individual Purchase or
// a Claimed Seat. A Student has at most one Enrollment per course; a Lapsed
// Student (one who lost theirs) can enroll again.
//
// Every function takes the database first (and Notifications next, when it
// sends any), so tests can hand in an in-memory database and the fake. Uses
// positional parameters (project convention).

export type Enrollment = typeof enrollments.$inferSelect;

export function findEnrollment(db: Queryable, userId: number, courseId: number) {
  return db
    .select()
    .from(enrollments)
    .where(
      and(eq(enrollments.userId, userId), eq(enrollments.courseId, courseId))
    )
    .get();
}

/**
 * Inserts a Student's Enrollment on a course, sending nothing: use it inside a
 * transaction. Throws if they already have an Enrollment on it or the course
 * doesn't exist.
 */
export function insertEnrollment(
  db: Queryable,
  userId: number,
  courseId: number,
  now: Date
): Enrollment {
  if (findEnrollment(db, userId, courseId)) {
    throw new Error("Student is already enrolled in this course");
  }

  const course = db.select().from(courses).where(eq(courses.id, courseId)).get();
  if (!course) {
    throw new Error("Course not found");
  }

  return db
    .insert(enrollments)
    .values({ userId, courseId, enrolledAt: now.toISOString() })
    .returning()
    .get();
}

/**
 * Enrolls a Student on a course, then tells the course's Instructor. Throws
 * like `insertEnrollment`.
 */
export async function enroll(
  db: Db,
  notifications: Notifications,
  userId: number,
  courseId: number,
  now: Date
): Promise<Enrollment> {
  const enrollment = insertEnrollment(db, userId, courseId, now);
  await notifyEnrollment(db, notifications, enrollment);
  return enrollment;
}

/**
 * Tells the course's Instructor that a Student got an Enrollment on it. Call it
 * once the Enrollment has committed. Every Enrollment counts, whether from an
 * Individual Purchase or a Claimed Seat, and a Lapsed Student's new one too.
 * Instructors get these only once they opt in to the Enrollments category.
 */
export async function notifyEnrollment(
  db: Db,
  notifications: Notifications,
  enrollment: Enrollment
) {
  const course = db
    .select({ title: courses.title, instructorId: courses.instructorId })
    .from(courses)
    .where(eq(courses.id, enrollment.courseId))
    .get();
  // Nobody is told about their own action: an Instructor enrolling on their
  // own course already knows.
  if (!course || course.instructorId === enrollment.userId) return;

  const instructor = getNotificationPerson(db, course.instructorId);
  const student = getNotificationPerson(db, enrollment.userId);
  if (!instructor || !student) return;

  await notifySafely(notifications, {
    kind: "enrollment-created",
    recipients: [instructor],
    sender: student,
    data: {
      enrollmentId: enrollment.id,
      courseId: enrollment.courseId,
      courseTitle: course.title,
    },
    idempotencyKey: `enrollment-created:${enrollment.id}`,
  });
}

/** A user as Notifications name them, or undefined if there's no such user. */
export function getNotificationPerson(
  db: Queryable,
  userId: number
): NotificationPerson | undefined {
  return db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      avatarUrl: users.avatarUrl,
    })
    .from(users)
    .where(eq(users.id, userId))
    .get();
}
