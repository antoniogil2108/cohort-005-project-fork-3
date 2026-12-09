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
      iconGroup: "discussion",
      title: "Ada Lovelace replied to your question on Generics",
      snippet: "Try a constraint on T.",
      href: "/courses/intro-to-ts/lessons/9#comment-42",
    });
  });

  const refund = {
    refundRequestId: 7,
    purchaseId: 3,
    courseTitle: "Intro to TypeScript",
    amount: 7900,
  };
  const pat = { name: "Pat Admin", avatarUrl: null };
  const times = {
    insertedAt: "2026-12-08T10:00:00Z",
    seenAt: null,
    readAt: null,
  };

  it("shows a Refund Request confirmation under Refund, with nowhere to go", () => {
    expect(
      describeNotification({
        id: "msg_2",
        kind: "refund-requested",
        data: refund,
        sender: null,
        ...times,
      })
    ).toEqual({
      iconGroup: "refund",
      title: "Your refund request for Intro to TypeScript is under review",
      snippet: "We'll let you know when it's decided. The refund is for $79.00.",
      href: null,
    });
  });

  it("shows a new Open Refund Request with who asked and why, linking to the admin refunds page", () => {
    expect(
      describeNotification({
        id: "msg_3",
        kind: "refund-request-opened",
        data: { ...refund, reason: "Not what I expected." },
        sender: { name: "Ada Lovelace", avatarUrl: null },
        ...times,
      })
    ).toEqual({
      iconGroup: "refund",
      title: "Ada Lovelace asked for a $79.00 refund on Intro to TypeScript",
      snippet: "Not what I expected.",
      href: "/admin/refunds",
    });
  });

  it("shows an approval with the decision note, linking to that Refund Request in Settings", () => {
    expect(
      describeNotification({
        id: "msg_4",
        kind: "refund-approved",
        data: { ...refund, note: "Sorry it wasn't for you." },
        sender: pat,
        ...times,
      })
    ).toEqual({
      iconGroup: "refund",
      title: "Your refund request for Intro to TypeScript was approved",
      snippet: "$79.00 is on its way back to you. Sorry it wasn't for you.",
      href: "/settings#refund-request-7",
    });
  });

  it("shows a decline with the decision note and that they can ask again, linking to that Refund Request in Settings", () => {
    expect(
      describeNotification({
        id: "msg_5",
        kind: "refund-declined",
        data: { ...refund, note: "You finished the course." },
        sender: pat,
        ...times,
      })
    ).toEqual({
      iconGroup: "refund",
      title: "Your refund request for Intro to TypeScript was declined",
      snippet:
        "You finished the course. You can raise a new refund request if something changes.",
      href: "/settings#refund-request-7",
    });
  });

  const sam = { name: "Sam Student", avatarUrl: null };

  it.each([
    [2, "2 Seats left."],
    [1, "1 Seat left."],
    [0, "No Seats left."],
  ])("shows a Seat claim under Team, with %i Seats left, linking to the Team", (seatsLeft, snippet) => {
    expect(
      describeNotification({
        id: "msg_6",
        kind: "seat-claimed",
        data: { purchaseId: 3, courseTitle: "Intro to TypeScript", seatsLeft },
        sender: sam,
        ...times,
      })
    ).toEqual({
      iconGroup: "team",
      title: "Sam Student claimed a Seat on Intro to TypeScript",
      snippet,
      href: "/team",
    });
  });

  it("shows a new Enrollment under Enrollment, linking to the course's Students", () => {
    expect(
      describeNotification({
        id: "msg_7",
        kind: "enrollment-created",
        data: { enrollmentId: 12, courseId: 4, courseTitle: "Intro to TypeScript" },
        sender: sam,
        ...times,
      })
    ).toEqual({
      iconGroup: "enrollment",
      title: "Sam Student enrolled in Intro to TypeScript",
      snippet: "A new Student on your course.",
      href: "/instructor/4/students",
    });
  });
});
