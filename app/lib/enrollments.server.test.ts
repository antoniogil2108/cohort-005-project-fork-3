import { describe, it, expect, beforeEach, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";
import { enroll } from "./enrollments.server";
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

function lapse(userId: number, courseId: number) {
  // Losing the Enrollment (e.g. an approved Refund Request) makes them Lapsed.
  db.delete(schema.enrollments)
    .where(
      and(
        eq(schema.enrollments.userId, userId),
        eq(schema.enrollments.courseId, courseId)
      )
    )
    .run();
}

describe("enroll", () => {
  it("gives a Student an Enrollment on the course", async () => {
    const enrollment = await enroll(db, notifications, base.user.id, base.course.id, NOW);

    expect(enrollment).toMatchObject({
      userId: base.user.id,
      courseId: base.course.id,
      enrolledAt: NOW.toISOString(),
      completedAt: null,
    });
  });

  it("allows at most one Enrollment per course", async () => {
    await enroll(db, notifications, base.user.id, base.course.id, NOW);

    await expect(
      enroll(db, notifications, base.user.id, base.course.id, NOW)
    ).rejects.toThrow("Student is already enrolled in this course");
  });

  it("lets a Lapsed Student enroll again", async () => {
    await enroll(db, notifications, base.user.id, base.course.id, NOW);
    lapse(base.user.id, base.course.id);
    const later = new Date(2026, 9, 20, 12, 0, 0);

    const again = await enroll(db, notifications, base.user.id, base.course.id, later);

    expect(again).toMatchObject({
      userId: base.user.id,
      courseId: base.course.id,
      enrolledAt: later.toISOString(),
    });
  });

  it("rejects a course that doesn't exist", async () => {
    await expect(enroll(db, notifications, base.user.id, 9999, NOW)).rejects.toThrow(
      "Course not found"
    );
  });
});

describe("Enrollment Notifications", () => {
  it("tells the course's Instructor which Student enrolled on which course", async () => {
    const enrollment = await enroll(db, notifications, base.user.id, base.course.id, NOW);

    expect(notifications.sent).toEqual([
      {
        kind: "enrollment-created",
        recipients: [
          {
            id: base.instructor.id,
            name: "Test Instructor",
            email: base.instructor.email,
            avatarUrl: base.instructor.avatarUrl,
          },
        ],
        sender: {
          id: base.user.id,
          name: "Test User",
          email: base.user.email,
          avatarUrl: base.user.avatarUrl,
        },
        data: {
          enrollmentId: enrollment.id,
          courseId: base.course.id,
          courseTitle: "Test Course",
        },
        idempotencyKey: `enrollment-created:${enrollment.id}`,
      },
    ]);
  });

  it("doesn't tell the Instructor when they enroll on their own course", async () => {
    await enroll(db, notifications, base.instructor.id, base.course.id, NOW);

    expect(notifications.sent).toEqual([]);
  });

  it("tells the Instructor again when a Lapsed Student enrolls again", async () => {
    await enroll(db, notifications, base.user.id, base.course.id, NOW);
    lapse(base.user.id, base.course.id);

    await enroll(db, notifications, base.user.id, base.course.id, NOW);

    const sent = notifications.sent.filter((n) => n.kind === "enrollment-created");
    expect(sent).toHaveLength(2);
    expect(sent[0].idempotencyKey).not.toBe(sent[1].idempotencyKey);
  });

  it("notifies nobody when the Enrollment is refused", async () => {
    await enroll(db, notifications, base.user.id, base.course.id, NOW);

    await enroll(db, notifications, base.user.id, base.course.id, NOW).catch(() => {});

    expect(notifications.sent).toHaveLength(1);
  });

  it("still enrolls the Student when sending the Notification fails", async () => {
    notifications.notify = async () => {
      throw new Error("Knock is down");
    };
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    const enrollment = await enroll(db, notifications, base.user.id, base.course.id, NOW);

    expect(enrollment.userId).toBe(base.user.id);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});
