import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";
import { createComment, deleteComment } from "./comments.server";

type TestDb = ReturnType<typeof createTestDb>;

const NOW = new Date(2026, 9, 6, 12, 0, 0);

let db: TestDb;
let base: ReturnType<typeof seedBaseData>;
let lessonId: number;
let otherLessonId: number;

beforeEach(() => {
  db = createTestDb();
  base = seedBaseData(db);

  const module = db
    .insert(schema.modules)
    .values({ courseId: base.course.id, title: "Basics", position: 1 })
    .returning()
    .get();

  lessonId = db
    .insert(schema.lessons)
    .values({ moduleId: module.id, title: "Lesson 1", position: 1 })
    .returning()
    .get().id;

  otherLessonId = db
    .insert(schema.lessons)
    .values({ moduleId: module.id, title: "Lesson 2", position: 2 })
    .returning()
    .get().id;
});

function ask(body = "How do closures work?", onLesson = lessonId) {
  return createComment(db, base.user.id, onLesson, null, body, NOW);
}

describe("createComment", () => {
  it("posts a Discussion Question with its body trimmed", () => {
    const question = createComment(
      db,
      base.user.id,
      lessonId,
      null,
      "  How do closures work?  ",
      NOW
    );

    expect(question).toMatchObject({
      userId: base.user.id,
      lessonId,
      parentId: null,
      body: "How do closures work?",
      createdAt: NOW.toISOString(),
      deletedAt: null,
    });
  });

  it("rejects a body that is empty once trimmed", () => {
    expect(() => ask("   ")).toThrow("Comment cannot be empty");
  });

  it("rejects a body over 5000 characters", () => {
    expect(() => ask("a".repeat(5001))).toThrow(
      "Comment must be 5000 characters or fewer"
    );
  });

  it("rejects a comment on a lesson that doesn't exist", () => {
    expect(() => ask("Hello?", 9999)).toThrow("Lesson not found");
  });

  it("posts a Discussion Reply under a Discussion Question", () => {
    const question = ask();

    const reply = createComment(
      db,
      base.instructor.id,
      lessonId,
      question.id,
      "Functions remember their scope.",
      NOW
    );

    expect(reply).toMatchObject({
      userId: base.instructor.id,
      parentId: question.id,
      body: "Functions remember their scope.",
    });
  });

  it("keeps a Discussion Reply one level deep", () => {
    const question = ask();
    const reply = createComment(
      db,
      base.instructor.id,
      lessonId,
      question.id,
      "An answer",
      NOW
    );

    expect(() =>
      createComment(db, base.user.id, lessonId, reply.id, "Thanks!", NOW)
    ).toThrow("Replies can only be one level deep");
  });

  it("rejects a reply to a comment on a different lesson", () => {
    const question = ask("Elsewhere?", otherLessonId);

    expect(() =>
      createComment(db, base.user.id, lessonId, question.id, "Hi", NOW)
    ).toThrow("Parent comment belongs to a different lesson");
  });

  it("rejects a reply to a comment that doesn't exist", () => {
    expect(() =>
      createComment(db, base.user.id, lessonId, 9999, "Hi", NOW)
    ).toThrow("Parent comment not found");
  });
});

describe("deleteComment", () => {
  it("lets the author soft-delete their own comment", () => {
    const question = ask();

    const deleted = deleteComment(db, question.id, base.user.id, false, NOW);

    expect(deleted).toMatchObject({
      id: question.id,
      body: "How do closures work?",
      deletedAt: NOW.toISOString(),
    });
  });

  it("stops anyone else who isn't staff deleting it", () => {
    const question = ask();

    expect(() =>
      deleteComment(db, question.id, base.instructor.id, false, NOW)
    ).toThrow("You can only delete your own comments");
  });

  it("lets staff delete someone else's comment", () => {
    const question = ask();

    const deleted = deleteComment(db, question.id, base.instructor.id, true, NOW);

    expect(deleted.deletedAt).toBe(NOW.toISOString());
  });

  it("leaves an already deleted comment as it was", () => {
    const question = ask();
    deleteComment(db, question.id, base.user.id, false, NOW);
    const later = new Date(2026, 9, 7, 12, 0, 0);

    const again = deleteComment(db, question.id, base.user.id, false, later);

    expect(again.deletedAt).toBe(NOW.toISOString());
  });

  it("rejects a comment that doesn't exist", () => {
    expect(() => deleteComment(db, 9999, base.user.id, true, NOW)).toThrow(
      "Comment not found"
    );
  });
});
