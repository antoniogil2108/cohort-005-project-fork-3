import { describe, it, expect, beforeEach, vi } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";
import { createComment, deleteComment } from "./comments.server";
import { fakeNotifications } from "./notifications.server";

type TestDb = ReturnType<typeof createTestDb>;

const NOW = new Date(2026, 9, 6, 12, 0, 0);

let db: TestDb;
let base: ReturnType<typeof seedBaseData>;
let notifications: ReturnType<typeof fakeNotifications>;
let lessonId: number;
let otherLessonId: number;

beforeEach(() => {
  db = createTestDb();
  base = seedBaseData(db);
  notifications = fakeNotifications();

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
  return createComment(
    db,
    notifications,
    base.user.id,
    onLesson,
    null,
    body,
    NOW
  );
}

function reply(questionId: number, byUserId: number, body = "An answer") {
  return createComment(
    db,
    notifications,
    byUserId,
    lessonId,
    questionId,
    body,
    NOW
  );
}

function addStudent(name: string) {
  return db
    .insert(schema.users)
    .values({
      name,
      email: `${name.toLowerCase()}@example.com`,
      role: schema.UserRole.Student,
    })
    .returning()
    .get();
}

describe("createComment", () => {
  it("posts a Discussion Question with its body trimmed", async () => {
    const question = await ask("  How do closures work?  ");

    expect(question).toMatchObject({
      userId: base.user.id,
      lessonId,
      parentId: null,
      body: "How do closures work?",
      createdAt: NOW.toISOString(),
      deletedAt: null,
    });
  });

  it("rejects a body that is empty once trimmed", async () => {
    await expect(ask("   ")).rejects.toThrow("Comment cannot be empty");
  });

  it("rejects a body over 5000 characters", async () => {
    await expect(ask("a".repeat(5001))).rejects.toThrow(
      "Comment must be 5000 characters or fewer"
    );
  });

  it("rejects a comment on a lesson that doesn't exist", async () => {
    await expect(ask("Hello?", 9999)).rejects.toThrow("Lesson not found");
  });

  it("posts a Discussion Reply under a Discussion Question", async () => {
    const question = await ask();

    const answer = await reply(
      question.id,
      base.instructor.id,
      "Functions remember their scope."
    );

    expect(answer).toMatchObject({
      userId: base.instructor.id,
      parentId: question.id,
      body: "Functions remember their scope.",
    });
  });

  it("keeps a Discussion Reply one level deep", async () => {
    const question = await ask();
    const answer = await reply(question.id, base.instructor.id);

    await expect(reply(answer.id, base.user.id, "Thanks!")).rejects.toThrow(
      "Replies can only be one level deep"
    );
  });

  it("rejects a reply to a comment on a different lesson", async () => {
    const question = await ask("Elsewhere?", otherLessonId);

    await expect(reply(question.id, base.user.id, "Hi")).rejects.toThrow(
      "Parent comment belongs to a different lesson"
    );
  });

  it("rejects a reply to a comment that doesn't exist", async () => {
    await expect(reply(9999, base.user.id, "Hi")).rejects.toThrow(
      "Parent comment not found"
    );
  });
});

describe("Discussion Reply Notifications", () => {
  it("notifies the Discussion Question's author when someone else replies", async () => {
    const question = await ask();

    const answer = await reply(
      question.id,
      base.instructor.id,
      "Functions remember their scope."
    );

    expect(notifications.sent).toEqual([
      {
        kind: "discussion-reply",
        recipients: [
          {
            id: base.user.id,
            name: "Test User",
            email: "test@example.com",
            avatarUrl: null,
          },
        ],
        sender: {
          id: base.instructor.id,
          name: "Test Instructor",
          email: "instructor@example.com",
          avatarUrl: null,
        },
        data: {
          commentId: answer.id,
          questionId: question.id,
          courseSlug: "test-course",
          lessonId,
          lessonTitle: "Lesson 1",
          snippet: "Functions remember their scope.",
        },
        idempotencyKey: `discussion-reply:${answer.id}`,
      },
    ]);
  });

  it("notifies nobody when the author replies in their own thread", async () => {
    const question = await ask();

    await reply(question.id, base.user.id, "Never mind, I worked it out.");

    expect(notifications.sent).toEqual([]);
  });

  it("notifies nobody about a new Discussion Question", async () => {
    await ask();

    expect(notifications.sent).toEqual([]);
  });

  it("notifies only the question's author, not earlier repliers", async () => {
    const ann = addStudent("Ann");
    const bob = addStudent("Bob");
    const question = await ask();
    await reply(question.id, ann.id, "Me too!");

    await reply(question.id, bob.id, "Here's how.");

    expect(
      notifications.sent.map((sent) => ({
        to: sent.recipients.map((r) => r.id),
        from: sent.sender?.id,
      }))
    ).toEqual([
      { to: [base.user.id], from: ann.id },
      { to: [base.user.id], from: bob.id },
    ]);
  });

  it("still saves the reply when sending the Notification fails", async () => {
    const question = await ask();
    notifications.notify = async () => {
      throw new Error("Knock is down");
    };
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    const answer = await reply(question.id, base.instructor.id);

    expect(answer).toMatchObject({ parentId: question.id, body: "An answer" });
    expect(
      db
        .select()
        .from(schema.comments)
        .all()
        .map((c) => c.id)
    ).toContain(answer.id);
    consoleError.mockRestore();
  });
});

describe("deleteComment", () => {
  it("lets the author soft-delete their own comment", async () => {
    const question = await ask();

    const deleted = deleteComment(db, question.id, base.user.id, false, NOW);

    expect(deleted).toMatchObject({
      id: question.id,
      body: "How do closures work?",
      deletedAt: NOW.toISOString(),
    });
  });

  it("stops anyone else who isn't staff deleting it", async () => {
    const question = await ask();

    expect(() =>
      deleteComment(db, question.id, base.instructor.id, false, NOW)
    ).toThrow("You can only delete your own comments");
  });

  it("lets staff delete someone else's comment", async () => {
    const question = await ask();

    const deleted = deleteComment(db, question.id, base.instructor.id, true, NOW);

    expect(deleted.deletedAt).toBe(NOW.toISOString());
  });

  it("leaves an already deleted comment as it was", async () => {
    const question = await ask();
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
