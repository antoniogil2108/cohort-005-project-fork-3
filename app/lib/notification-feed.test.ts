import { describe, expect, it } from "vitest";
import { describeNotification, type FeedNotification } from "./notification-feed";

const discussionReply: FeedNotification = {
  id: "msg_1",
  kind: "discussion-reply",
  data: {
    commentId: 42,
    questionId: 40,
    courseSlug: "intro-to-ts",
    lessonId: 9,
    lessonTitle: "Generics",
    snippet: "Try a constraint on T.",
  },
  sender: { name: "Ada Lovelace", avatarUrl: "https://example.com/ada.png" },
  insertedAt: "2026-12-08T10:00:00Z",
  seenAt: null,
  readAt: null,
};

describe("describeNotification", () => {
  it("shows a Discussion Reply under Discussion, linking to the reply on its lesson", () => {
    expect(describeNotification(discussionReply)).toEqual({
      category: "discussion",
      title: "Ada Lovelace replied to your question on Generics",
      snippet: "Try a constraint on T.",
      href: "/courses/intro-to-ts/lessons/9#comment-42",
    });
  });
});
