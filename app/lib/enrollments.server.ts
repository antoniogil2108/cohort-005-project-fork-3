import { and, eq } from "drizzle-orm";
import { courses, enrollments } from "~/db/schema";
import type { Queryable } from "~/lib/refunds.server";

// ─── Enrollment ───
// Giving a Student their Enrollment on a course, from an Individual Purchase or
// a Claimed Seat. A Student has at most one Enrollment per course; a Lapsed
// Student (one who lost theirs) can enroll again.
//
// Every function takes the database first, so tests can hand in an in-memory
// one. Uses positional parameters (project convention).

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
 * Enrolls a Student on a course. Throws if they already have an Enrollment on
 * it or the course doesn't exist.
 */
export function enroll(
  db: Queryable,
  userId: number,
  courseId: number,
  now: Date
) {
  if (findEnrollment(db, userId, courseId)) {
    throw new Error("User is already enrolled in this course");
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
