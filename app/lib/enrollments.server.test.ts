import { describe, it, expect, beforeEach } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";
import { enroll } from "./enrollments.server";

type TestDb = ReturnType<typeof createTestDb>;

const NOW = new Date(2026, 9, 6, 12, 0, 0);

let db: TestDb;
let base: ReturnType<typeof seedBaseData>;

beforeEach(() => {
  db = createTestDb();
  base = seedBaseData(db);
});

describe("enroll", () => {
  it("gives a Student an Enrollment on the course", () => {
    const enrollment = enroll(db, base.user.id, base.course.id, NOW);

    expect(enrollment).toMatchObject({
      userId: base.user.id,
      courseId: base.course.id,
      enrolledAt: NOW.toISOString(),
      completedAt: null,
    });
  });

  it("allows at most one Enrollment per course", () => {
    enroll(db, base.user.id, base.course.id, NOW);

    expect(() => enroll(db, base.user.id, base.course.id, NOW)).toThrow(
      "User is already enrolled in this course"
    );
  });

  it("lets a Lapsed Student enroll again", () => {
    enroll(db, base.user.id, base.course.id, NOW);
    // Losing the Enrollment (e.g. an approved Refund Request) makes them Lapsed.
    db.delete(schema.enrollments)
      .where(
        and(
          eq(schema.enrollments.userId, base.user.id),
          eq(schema.enrollments.courseId, base.course.id)
        )
      )
      .run();
    const later = new Date(2026, 9, 20, 12, 0, 0);

    const again = enroll(db, base.user.id, base.course.id, later);

    expect(again).toMatchObject({
      userId: base.user.id,
      courseId: base.course.id,
      enrolledAt: later.toISOString(),
    });
  });

  it("rejects a course that doesn't exist", () => {
    expect(() => enroll(db, base.user.id, 9999, NOW)).toThrow(
      "Course not found"
    );
  });
});
