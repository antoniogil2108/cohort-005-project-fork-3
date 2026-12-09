import { eq } from "drizzle-orm";
import { comments, courses, lessons, modules, users } from "~/db/schema";
import type { Db } from "~/lib/refunds.server";
import { MAX_COMMENT_LENGTH, MIN_COMMENT_LENGTH } from "~/lib/comments";
import { snippetOf } from "~/lib/notification-kinds";
import {
  notifySafely,
  type NotificationPerson,
  type Notifications,
} from "~/lib/notifications.server";

// ─── Discussion comments ───
// Posting a Discussion Question or a Discussion Reply, and soft-deleting one.
// Both the lesson page and the instructor questions page post through here.
//
// Every function takes the database first (and Notifications next, where it
// sends any), so tests can hand in an in-memory database and the fake
// Notifications. Uses positional parameters (project convention).

export function getCommentById(db: Db, commentId: number) {
  return db.select().from(comments).where(eq(comments.id, commentId)).get();
}

type CourseForLesson = NonNullable<ReturnType<typeof getCourseForLesson>>;

function getCourseForLesson(db: Db, lessonId: number) {
  return db
    .select({
      courseId: courses.id,
      courseSlug: courses.slug,
      instructorId: courses.instructorId,
      lessonTitle: lessons.title,
    })
    .from(lessons)
    .innerJoin(modules, eq(lessons.moduleId, modules.id))
    .innerJoin(courses, eq(modules.courseId, courses.id))
    .where(eq(lessons.id, lessonId))
    .get();
}

export function assertValidCommentBody(body: string) {
  const trimmed = body.trim();
  if (trimmed.length < MIN_COMMENT_LENGTH) {
    throw new Error("Comment cannot be empty");
  }
  if (trimmed.length > MAX_COMMENT_LENGTH) {
    throw new Error(
      `Comment must be ${MAX_COMMENT_LENGTH} characters or fewer`
    );
  }
  return trimmed;
}

/**
 * Posts a Discussion Question (no parent) or a Discussion Reply (parent is a
 * Discussion Question on the same lesson). Throws an Error with a message the
 * user can act on when the comment isn't allowed.
 */
export async function createComment(
  db: Db,
  notifications: Notifications,
  userId: number,
  lessonId: number,
  parentId: number | null,
  body: string,
  now: Date
) {
  const trimmed = assertValidCommentBody(body);

  const course = getCourseForLesson(db, lessonId);
  if (!course) {
    throw new Error("Lesson not found");
  }

  const parent = parentId === null ? null : getCommentById(db, parentId);
  if (parentId !== null) {
    if (!parent) {
      throw new Error("Parent comment not found");
    }
    if (parent.lessonId !== lessonId) {
      throw new Error("Parent comment belongs to a different lesson");
    }
    if (parent.parentId !== null) {
      throw new Error("Replies can only be one level deep");
    }
  }

  const comment = db
    .insert(comments)
    .values({
      userId,
      lessonId,
      parentId,
      body: trimmed,
      createdAt: now.toISOString(),
    })
    .returning()
    .get();

  if (parent) {
    await notifyDiscussionReply(db, notifications, comment, parent, course);
  }

  return comment;
}

type Comment = NonNullable<ReturnType<typeof getCommentById>>;

function getPerson(db: Db, userId: number): NotificationPerson | undefined {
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

/**
 * Tells the Discussion Question's author about a reply. Only the author is
 * notified, never a reply's own author, and never others in the thread.
 */
async function notifyDiscussionReply(
  db: Db,
  notifications: Notifications,
  reply: Comment,
  question: Comment,
  course: CourseForLesson
) {
  if (reply.userId === question.userId) return;

  const recipient = getPerson(db, question.userId);
  const sender = getPerson(db, reply.userId);
  if (!recipient || !sender) return;

  await notifySafely(notifications, {
    kind: "discussion-reply",
    recipients: [recipient],
    sender,
    data: {
      commentId: reply.id,
      questionId: question.id,
      courseSlug: course.courseSlug,
      lessonId: reply.lessonId,
      lessonTitle: course.lessonTitle,
      snippet: snippetOf(reply.body),
    },
    idempotencyKey: `discussion-reply:${reply.id}`,
  });
}

/**
 * Soft-deletes a comment. Its author may delete it, and so may staff
 * (the course's Instructor or a Platform Admin). Deleting twice is harmless.
 */
export function deleteComment(
  db: Db,
  commentId: number,
  userId: number,
  isStaff: boolean,
  now: Date
) {
  const existing = getCommentById(db, commentId);
  if (!existing) {
    throw new Error("Comment not found");
  }
  if (existing.userId !== userId && !isStaff) {
    throw new Error("You can only delete your own comments");
  }
  if (existing.deletedAt !== null) {
    return existing;
  }

  return db
    .update(comments)
    .set({ deletedAt: now.toISOString() })
    .where(eq(comments.id, commentId))
    .returning()
    .get();
}
