// PROTOTYPE — throwaway. The `data` payload each catalogue Notification carries
// to Knock; the Notification Feed renders rows from it.
export type NotificationData =
  | {
      kind: "refund_request_raised";
      actorName: string;
      courseTitle: string;
      purchaseKind: "Individual Purchase" | "Team Licence";
      amount: string;
      reason: string;
      url: string;
    }
  | {
      kind: "refund_request_decided";
      actorName: string;
      courseTitle: string;
      outcome: "approved" | "declined";
      decisionNote: string;
      lost?: string;
      url: string;
    }
  | {
      kind: "seat_claimed";
      actorName: string;
      courseTitle: string;
      seatsRemaining: number;
      url: string;
    }
  | {
      kind: "question_asked";
      actorName: string;
      courseTitle: string;
      lessonTitle: string;
      excerpt: string;
      url: string;
    }
  | {
      kind: "reply_posted";
      actorName: string;
      courseTitle: string;
      lessonTitle: string;
      excerpt: string;
      deleted?: boolean;
      url: string;
    };
