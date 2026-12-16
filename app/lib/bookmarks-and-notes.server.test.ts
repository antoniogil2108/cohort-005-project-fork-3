import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";
import {
  getNote,
  isBookmarked,
  listBookmarks,
  listNotes,
  saveNote,
  toggleBookmark,
} from "./bookmarks-and-notes.server";
import { fakeNotifications } from "./notifications.fake.server";
import { approveRefundRequest, raiseRefundRequest } from "./refunds.server";

const NOW = new Date(2026, 9, 6, 12, 0, 0);
const LATER = new Date(2026, 9, 6, 13, 0, 0);
const LATEST = new Date(2026, 9, 6, 14, 0, 0);

let db: ReturnType<typeof createTestDb>;
let base: ReturnType<typeof seedBaseData>;
let studentId: number;
let otherStudentId: number;
let lessonId: number;
let otherLessonId: number;

beforeEach(() => {
  db = createTestDb();
  base = seedBaseData(db);
  studentId = base.user.id;
  otherStudentId = db
    .insert(schema.users)
    .values({
      name: "Ben",
      email: "ben@example.com",
      role: schema.UserRole.Student,
    })
    .returning()
    .get().id;

  const module = db
    .insert(schema.modules)
    .values({ courseId: base.course.id, title: "Basics", position: 1 })
    .returning()
    .get();
  [lessonId, otherLessonId] = [1, 2].map(
    (position) =>
      db
        .insert(schema.lessons)
        .values({ moduleId: module.id, title: `Lesson ${position}`, position })
        .returning()
        .get().id
  );
});

describe("toggling a Bookmark", () => {
  it("adds one, then removes it", () => {
    expect(toggleBookmark(db, studentId, lessonId, NOW)).toBe(true);
    expect(isBookmarked(db, studentId, lessonId)).toBe(true);

    expect(toggleBookmark(db, studentId, lessonId, LATER)).toBe(false);
    expect(isBookmarked(db, studentId, lessonId)).toBe(false);
  });

  it("leaves other Students and other Lessons alone", () => {
    toggleBookmark(db, otherStudentId, lessonId, NOW);
    toggleBookmark(db, studentId, otherLessonId, NOW);

    toggleBookmark(db, studentId, lessonId, NOW);
    toggleBookmark(db, studentId, lessonId, NOW);

    expect(isBookmarked(db, otherStudentId, lessonId)).toBe(true);
    expect(isBookmarked(db, studentId, otherLessonId)).toBe(true);
  });

  it("has the database refuse a second Bookmark on the same Lesson", () => {
    toggleBookmark(db, studentId, lessonId, NOW);

    expect(() =>
      db.insert(schema.bookmarks).values({ userId: studentId, lessonId }).run()
    ).toThrow(/UNIQUE/);
  });
});

describe("saving a Note", () => {
  it("creates one with the body trimmed and otherwise as typed", () => {
    saveNote(db, studentId, lessonId, "  # not a *heading*\nline two  ", NOW);

    expect(getNote(db, studentId, lessonId)).toMatchObject({
      body: "# not a *heading*\nline two",
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
    });
  });

  it("replaces the body and moves only the last edited time on", () => {
    saveNote(db, studentId, lessonId, "First", NOW);
    saveNote(db, studentId, lessonId, "Second", LATER);

    expect(listNotes(db, studentId)).toHaveLength(1);
    expect(getNote(db, studentId, lessonId)).toMatchObject({
      body: "Second",
      createdAt: NOW.toISOString(),
      updatedAt: LATER.toISOString(),
    });
  });

  it("keeps each Student's Note separate", () => {
    saveNote(db, studentId, lessonId, "Mine", NOW);
    saveNote(db, otherStudentId, lessonId, "Theirs", NOW);

    expect(getNote(db, studentId, lessonId)?.body).toBe("Mine");
    expect(getNote(db, otherStudentId, lessonId)?.body).toBe("Theirs");
  });

  it("has the database refuse a second Note on the same Lesson", () => {
    saveNote(db, studentId, lessonId, "First", NOW);

    expect(() =>
      db
        .insert(schema.notes)
        .values({ userId: studentId, lessonId, body: "Second" })
        .run()
    ).toThrow(/UNIQUE/);
  });

  it("accepts exactly 2,000 characters", () => {
    expect(
      saveNote(db, studentId, lessonId, "a".repeat(2000), NOW)
    ).toMatchObject({ ok: true });
  });

  it("refuses more than 2,000 characters and keeps the Note as it was", () => {
    saveNote(db, studentId, lessonId, "Original", NOW);

    expect(saveNote(db, studentId, lessonId, "a".repeat(2001), LATER)).toEqual({
      ok: false,
      error: "Note must be 2000 characters or fewer. It has not been saved.",
    });
    expect(getNote(db, studentId, lessonId)).toMatchObject({
      body: "Original",
      updatedAt: NOW.toISOString(),
    });
  });

  it("removes the Note when the body is emptied", () => {
    saveNote(db, studentId, lessonId, "Something", NOW);

    expect(saveNote(db, studentId, lessonId, "  \n ", LATER)).toEqual({
      ok: true,
      note: null,
    });
    expect(listNotes(db, studentId)).toEqual([]);
  });
});

describe("the Saved lists", () => {
  it("lists only the Student's own Bookmarks, newest first", () => {
    toggleBookmark(db, studentId, lessonId, NOW);
    toggleBookmark(db, studentId, otherLessonId, LATER);
    toggleBookmark(db, otherStudentId, lessonId, LATEST);

    expect(listBookmarks(db, studentId)).toMatchObject([
      {
        lessonId: otherLessonId,
        lessonTitle: "Lesson 2",
        courseTitle: "Test Course",
        courseSlug: "test-course",
      },
      { lessonId, lessonTitle: "Lesson 1" },
    ]);
  });

  it("lists only the Student's own Notes, last edited first", () => {
    saveNote(db, studentId, lessonId, "One", NOW);
    saveNote(db, studentId, otherLessonId, "Two", LATER);
    saveNote(db, studentId, lessonId, "One, edited", LATEST);
    saveNote(db, otherStudentId, lessonId, "Not yours", LATEST);

    expect(listNotes(db, studentId)).toMatchObject([
      {
        body: "One, edited",
        lessonTitle: "Lesson 1",
        courseTitle: "Test Course",
        courseSlug: "test-course",
      },
      { body: "Two", lessonTitle: "Lesson 2" },
    ]);
  });
});

describe("approving a Refund Request", () => {
  it("keeps the Student's Bookmarks and Notes", async () => {
    const platformAdmin = db
      .insert(schema.users)
      .values({
        name: "Pat Admin",
        email: "pat@example.com",
        role: schema.UserRole.Admin,
      })
      .returning()
      .get();
    const purchase = db
      .insert(schema.purchases)
      .values({
        userId: studentId,
        courseId: base.course.id,
        amountPaid: 7900,
        createdAt: NOW.toISOString(),
      })
      .returning()
      .get();
    db.insert(schema.enrollments)
      .values({ userId: studentId, courseId: base.course.id })
      .run();
    toggleBookmark(db, studentId, lessonId, NOW);
    saveNote(db, studentId, lessonId, "Keep me", NOW);

    const notifications = fakeNotifications();
    const raised = await raiseRefundRequest(
      db,
      purchase.id,
      studentId,
      "Not for me.",
      NOW,
      notifications
    );
    if (!raised.ok) throw new Error(raised.error);
    const approved = await approveRefundRequest(
      db,
      raised.refundRequestId,
      platformAdmin.id,
      null,
      LATER,
      notifications
    );

    expect(approved.ok).toBe(true);

    expect(db.select().from(schema.enrollments).all()).toEqual([]);
    expect(isBookmarked(db, studentId, lessonId)).toBe(true);
    expect(getNote(db, studentId, lessonId)?.body).toBe("Keep me");
  });
});
