import { z } from "zod";

// ─── Notification kinds ───
// Every kind of Notification Cadence sends, and the data each one carries.
// Shared by the server Notifications port (which sends them) and the client
// Notification Feed port (which parses them back and writes the row text), so
// both sides agree on the shape.
//
// Keep each data object flat, with only string, number, boolean or null values:
// the vendor flattens trigger data and can only filter on top-level scalars
// (archiving by `commentId` relies on that).
//
// Add a kind by adding an entry to `notificationDataSchemas`.

export const notificationDataSchemas = {
  "discussion-question": z.object({
    /** The Discussion Question that caused the Notification. */
    commentId: z.number(),
    courseSlug: z.string(),
    lessonId: z.number(),
    lessonTitle: z.string(),
    snippet: z.string(),
  }),
  "discussion-reply": z.object({
    /** The Discussion Reply that caused the Notification. */
    commentId: z.number(),
    questionId: z.number(),
    courseSlug: z.string(),
    lessonId: z.number(),
    lessonTitle: z.string(),
    snippet: z.string(),
  }),
  /** To the buyer: Cadence has their Refund Request and it's under review. */
  "refund-requested": z.object({
    refundRequestId: z.number(),
    purchaseId: z.number(),
    courseTitle: z.string(),
    /** In cents. */
    amount: z.number(),
  }),
  /** To every Platform Admin: a buyer raised a Refund Request to decide. */
  "refund-request-opened": z.object({
    refundRequestId: z.number(),
    purchaseId: z.number(),
    courseTitle: z.string(),
    /** In cents. */
    amount: z.number(),
    reason: z.string(),
  }),
  /** To the buyer: a Platform Admin approved their Refund Request. */
  "refund-approved": z.object({
    refundRequestId: z.number(),
    purchaseId: z.number(),
    courseTitle: z.string(),
    /** In cents. */
    amount: z.number(),
    /** The decision note, optional on an approval. */
    note: z.string().nullable(),
  }),
  /** To the buyer: a Platform Admin declined their Refund Request. */
  "refund-declined": z.object({
    refundRequestId: z.number(),
    purchaseId: z.number(),
    courseTitle: z.string(),
    /** In cents. */
    amount: z.number(),
    /** The decision note, always given on a decline. */
    note: z.string(),
  }),
  /** To the Team Admin who bought a Team Licence: a Student claimed a Seat. */
  "seat-claimed": z.object({
    /** The Team Licence the Seat is on. */
    purchaseId: z.number(),
    courseTitle: z.string(),
    /** Unclaimed Seats left on the Team Licence after this claim. */
    seatsLeft: z.number(),
  }),
  /** To the course's Instructor: a Student got an Enrollment on it. */
  "enrollment-created": z.object({
    enrollmentId: z.number(),
    courseId: z.number(),
    courseTitle: z.string(),
  }),
};

export type NotificationKind = keyof typeof notificationDataSchemas;

export type NotificationData = {
  [K in NotificationKind]: z.infer<(typeof notificationDataSchemas)[K]>;
};

export function isNotificationKind(value: unknown): value is NotificationKind {
  return typeof value === "string" && Object.hasOwn(notificationDataSchemas, value);
}

// ─── Notification categories ───
// The categories people turn on or off on /settings. Each Notification kind
// belongs to one. The keys are also the Knock workflow categories, so they
// must match the categories set on the workflows in the Knock dashboard.

export const notificationCategories = [
  "refund-request-updates",
  "open-refund-requests",
  "seat-claims",
  "enrollments",
  "discussion-questions",
  "discussion-replies",
] as const;

export type NotificationCategory = (typeof notificationCategories)[number];

/**
 * Where a Notification is delivered. Preferences are stored per category and
 * channel; v1 has only the Notification Feed.
 */
export type NotificationChannel = "feed";

/** On or off, per category, for the Notification Feed. */
export type NotificationPreferences = Record<NotificationCategory, boolean>;

/** What every person starts with: all on except Enrollments. */
export const defaultNotificationPreferences: NotificationPreferences = {
  "refund-request-updates": true,
  "open-refund-requests": true,
  "seat-claims": true,
  enrollments: false,
  "discussion-questions": true,
  "discussion-replies": true,
};

const SNIPPET_LENGTH = 140;

/** A one-line excerpt of a comment body for a Notification row. */
export function snippetOf(body: string) {
  const oneLine = body.replace(/\s+/g, " ").trim();
  return oneLine.length > SNIPPET_LENGTH
    ? `${oneLine.slice(0, SNIPPET_LENGTH - 1).trimEnd()}…`
    : oneLine;
}
