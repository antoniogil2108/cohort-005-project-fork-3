import { describe, it, expect, beforeEach, vi } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";
import { createComment, deleteComment } from "./comments.server";
import { fakeNotifications } from "./notifications.server";
import type { NotificationKind } from "./notification-kinds";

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

function sentOfKind(kind: NotificationKind) {
  return notifications.sent.filter((sent) => sent.kind === kind);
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

describe("Discussion Question Notifications", () => {
  it("notifies the course's Instructor when a Student asks", async () => {
    const question = await ask("How do   closures\nwork?");

    expect(notifications.sent).toEqual([
      {
        kind: "discussion-question",
        recipients: [
          {
            id: base.instructor.id,
            name: "Test Instructor",
            email: "instructor@example.com",
            avatarUrl: null,
          },
        ],
        sender: {
          id: base.user.id,
          name: "Test User",
          email: "test@example.com",
          avatarUrl: null,
        },
        data: {
          commentId: question.id,
          courseSlug: "test-course",
          lessonId,
          lessonTitle: "Lesson 1",
          snippet: "How do closures work?",
        },
        idempotencyKey: `discussion-question:${question.id}`,
      },
    ]);
  });

  it("notifies nobody when the Instructor asks on their own course", async () => {
    await createComment(
      db,
      notifications,
      base.instructor.id,
      lessonId,
      null,
      "Any questions so far?",
      NOW
    );

    expect(notifications.sent).toEqual([]);
  });

  it("notifies the Instructor when a Platform Admin asks", async () => {
    const admin = db
      .insert(schema.users)
      .values({
        name: "Ada Admin",
        email: "ada@example.com",
        role: schema.UserRole.Admin,
      })
      .returning()
      .get();

    await createComment(
      db,
      notifications,
      admin.id,
      lessonId,
      null,
      "Is this lesson up to date?",
      NOW
    );

    expect(
      notifications.sent.map((sent) => ({
        kind: sent.kind,
        to: sent.recipients.map((r) => r.id),
        from: sent.sender?.id,
      }))
    ).toEqual([
      { kind: "discussion-question", to: [base.instructor.id], from: admin.id },
    ]);
  });

  it("still saves the question when sending the Notification fails", async () => {
    notifications.notify = async () => {
      throw new Error("Knock is down");
    };
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    const question = await ask();

    expect(question).toMatchObject({ parentId: null, body: "How do closures work?" });
    consoleError.mockRestore();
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

    expect(sentOfKind("discussion-reply")).toEqual([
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

    expect(sentOfKind("discussion-reply")).toEqual([]);
  });

  it("notifies only the question's author, not earlier repliers", async () => {
    const ann = addStudent("Ann");
    const bob = addStudent("Bob");
    const question = await ask();
    await reply(question.id, ann.id, "Me too!");

    await reply(question.id, bob.id, "Here's how.");

    expect(
      sentOfKind("discussion-reply").map((sent) => ({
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
  function remove(
    commentId: number,
    byUserId: number,
    isStaff: boolean,
    now = NOW
  ) {
    return deleteComment(db, notifications, commentId, byUserId, isStaff, now);
  }

  it("lets the author soft-delete their own comment", async () => {
    const question = await ask();

    const deleted = await remove(question.id, base.user.id, false);

    expect(deleted).toMatchObject({
      id: question.id,
      body: "How do closures work?",
      deletedAt: NOW.toISOString(),
    });
  });

  it("stops anyone else who isn't staff deleting it", async () => {
    const question = await ask();

    await expect(
      remove(question.id, base.instructor.id, false)
    ).rejects.toThrow("You can only delete your own comments");
    expect(notifications.archivedComments).toEqual([]);
  });

  it("lets staff delete someone else's comment", async () => {
    const question = await ask();

    const deleted = await remove(question.id, base.instructor.id, true);

    expect(deleted.deletedAt).toBe(NOW.toISOString());
  });

  it("leaves an already deleted comment as it was", async () => {
    const question = await ask();
    await remove(question.id, base.user.id, false);
    const later = new Date(2026, 9, 7, 12, 0, 0);

    const again = await remove(question.id, base.user.id, false, later);

    expect(again.deletedAt).toBe(NOW.toISOString());
    expect(notifications.archivedComments).toEqual([question.id]);
  });

  it("rejects a comment that doesn't exist", async () => {
    await expect(remove(9999, base.user.id, true)).rejects.toThrow(
      "Comment not found"
    );
  });

  it("archives only a deleted question's own Notification, not its replies'", async () => {
    const question = await ask();
    await reply(question.id, base.instructor.id);

    await remove(question.id, base.user.id, false);

    expect(notifications.archivedComments).toEqual([question.id]);
  });

  it("archives a deleted reply's Notification", async () => {
    const question = await ask();
    const answer = await reply(question.id, base.instructor.id);

    await remove(answer.id, base.instructor.id, false);

    expect(notifications.archivedComments).toEqual([answer.id]);
  });

  it("still deletes the comment when archiving its Notifications fails", async () => {
    const question = await ask();
    notifications.archiveForComment = async () => {
      throw new Error("Knock is down");
    };
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    const deleted = await remove(question.id, base.user.id, false);

    expect(deleted.deletedAt).toBe(NOW.toISOString());
    consoleError.mockRestore();
  });
});
