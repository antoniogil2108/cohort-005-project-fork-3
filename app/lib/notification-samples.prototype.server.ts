// PROTOTYPE — throwaway. A few Notifications from the v1 catalogue (issue #10),
// built from real seed-database users, courses, lessons and comments, so the
// Notification Feed variants can be judged against realistic content.
import type { NotificationData } from "./knock.prototype.server";

type Person = { id: number; name: string; email: string };

export const people = {
  alex: { id: 1, name: "Alex Rivera", email: "alex.rivera@ralph.dev" }, // Platform Admin
  sarah: { id: 2, name: "Sarah Chen", email: "sarah.chen@ralph.dev" }, // Instructor, Introduction to TypeScript
  emma: { id: 5, name: "Emma Wilson", email: "emma.wilson@student.dev" }, // Student
  james: { id: 6, name: "James Park", email: "james.park@student.dev" },
  olivia: { id: 7, name: "Olivia Martinez", email: "olivia.martinez@student.dev" },
  sophia: { id: 9, name: "Sophia Davis", email: "sophia.davis@student.dev" },
  bossy: { id: 10, name: "Bossy McBossface", email: "bossy.mcbossface@student.dev" }, // Team Admin
  noah: { id: 12, name: "Noah Blackwood", email: "noah.blackwood@student.dev" },
  isla: { id: 13, name: "Isla Fernandes", email: "isla.fernandes@student.dev" },
} satisfies Record<string, Person>;

const TS = { title: "Introduction to TypeScript", slug: "introduction-to-typescript" };
const lesson = (id: number) => `/courses/${TS.slug}/lessons/${id}`;

export type Sample = { recipient: Person; actor: Person | null; data: NotificationData };

// Ordered oldest → newest, so the newest lands on top of each feed.
export const seedSamples: Sample[] = [
  // 1. Refund Request raised → every Platform Admin
  {
    recipient: people.alex,
    actor: people.olivia,
    data: {
      kind: "refund_request_raised",
      actorName: people.olivia.name,
      courseTitle: TS.title,
      purchaseKind: "Individual Purchase",
      amount: "$49.99",
      reason: "The course moves too fast for me, I'd rather start with something gentler.",
      url: "/admin/refunds",
    },
  },
  {
    recipient: people.alex,
    actor: people.bossy,
    data: {
      kind: "refund_request_raised",
      actorName: people.bossy.name,
      courseTitle: "Building REST APIs with Node.js",
      purchaseKind: "Team Licence",
      amount: "$299.00",
      reason: "We bought 10 Seats but only half the team needs it.",
      url: "/admin/refunds",
    },
  },
  // 2. Refund Request decided → the buyer
  {
    recipient: people.emma,
    actor: people.alex,
    data: {
      kind: "refund_request_decided",
      actorName: people.alex.name,
      courseTitle: "Building REST APIs with Node.js",
      outcome: "declined",
      decisionNote: "You've completed 80% of the lessons, which is past our refund window.",
      url: "/courses/building-rest-apis-with-nodejs",
    },
  },
  {
    recipient: people.bossy,
    actor: people.alex,
    data: {
      kind: "refund_request_decided",
      actorName: people.alex.name,
      courseTitle: "Building REST APIs with Node.js",
      outcome: "approved",
      decisionNote: "Refunded the 5 Unclaimed Seats.",
      lost: "5 Unclaimed Seats",
      url: "/team",
    },
  },
  // 3. Seat claimed → the Team Admin
  {
    recipient: people.bossy,
    actor: people.noah,
    data: {
      kind: "seat_claimed",
      actorName: people.noah.name,
      courseTitle: TS.title,
      seatsRemaining: 4,
      url: "/team",
    },
  },
  {
    recipient: people.bossy,
    actor: people.isla,
    data: {
      kind: "seat_claimed",
      actorName: people.isla.name,
      courseTitle: TS.title,
      seatsRemaining: 3,
      url: "/team",
    },
  },
  // 4. Question asked → the course's Instructor
  {
    recipient: people.sarah,
    actor: people.olivia,
    data: {
      kind: "question_asked",
      actorName: people.olivia.name,
      courseTitle: TS.title,
      lessonTitle: "Function Types",
      excerpt: "Why does this fail to infer? I expected `T` to come out as `string`…",
      url: `${lesson(8)}#comment-4`,
    },
  },
  {
    recipient: people.sarah,
    actor: people.sophia,
    data: {
      kind: "question_asked",
      actorName: people.sophia.name,
      courseTitle: TS.title,
      lessonTitle: "Arrays and Tuples",
      excerpt: "Is there a reason to prefer `interface` over `type` here, or is it taste?",
      url: `${lesson(5)}#comment-5`,
    },
  },
  // 5. Reply posted → the parent comment's author
  {
    recipient: people.emma,
    actor: people.sarah,
    data: {
      kind: "reply_posted",
      actorName: people.sarah.name,
      courseTitle: TS.title,
      lessonTitle: "Your First TypeScript Program",
      excerpt: "That usually means TypeScript is installed locally but not on your PATH. Try `npx tsc`.",
      url: `${lesson(3)}#comment-2`,
    },
  },
  {
    recipient: people.james,
    actor: people.emma,
    data: {
      kind: "reply_posted",
      actorName: people.emma.name,
      courseTitle: TS.title,
      lessonTitle: "Primitive Types",
      excerpt: "I think it only affects the null checks, but I'd like a second opinion.",
      url: `${lesson(4)}#comment-7`,
    },
  },
  // Edge: the Reply was deleted after the Notification went out.
  {
    recipient: people.emma,
    actor: people.james,
    data: {
      kind: "reply_posted",
      actorName: people.james.name,
      courseTitle: TS.title,
      lessonTitle: "What is TypeScript?",
      excerpt: "",
      deleted: true,
      url: `${lesson(1)}#comment-8`,
    },
  },
];

// One random catalogue Notification addressed to `recipient`, for the
// "Fire a test Notification" button. Ignores who would really receive it.
export function randomSampleFor(recipient: Person): Sample {
  const pool = seedSamples.filter((s) => s.actor?.id !== recipient.id && !("deleted" in s.data && s.data.deleted));
  const pick = pool[Math.floor(Math.random() * pool.length)];
  return { ...pick, recipient };
}
