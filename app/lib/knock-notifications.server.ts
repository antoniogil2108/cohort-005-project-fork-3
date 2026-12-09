import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import Knock, { signUserToken } from "@knocklabs/node";
import {
  defaultNotificationPreferences,
  notificationCategories,
  type NotificationKind,
  type NotificationPreferences,
} from "~/lib/notification-kinds";
import type {
  NotificationPerson,
  Notifications,
} from "~/lib/notifications.server";

// ─── Knock adapter for Notifications ───
// The only server code that imports `@knocklabs/node` or reads the Knock
// keys. Cadence names map to Knock keys here.
//
// Every workflow named below must exist and be committed in the Knock
// environment, with a single in-app feed step and its category: an
// uncommitted workflow returns 404 and has no runtime category.

/** Cadence Notification kind → Knock workflow key. */
const WORKFLOW_KEYS: Record<NotificationKind, string> = {
  "discussion-question": "discussion-question",
  "discussion-reply": "discussion-reply",
  "refund-requested": "refund-requested",
  "refund-request-opened": "refund-request-opened",
  "refund-approved": "refund-approved",
  "refund-declined": "refund-declined",
  "seat-claimed": "seat-claimed",
  "enrollment-created": "enrollment-created",
};

/** Lifetime of a signed user token for the browser feed. */
const USER_TOKEN_SECONDS = 60 * 60;

export type KnockConfig = {
  secretKey: string;
  publicKey: string;
  signingKey: string;
  feedChannelId: string;
};

function knockUser(person: NotificationPerson) {
  return {
    id: String(person.id),
    name: person.name,
    email: person.email,
    avatar: person.avatarUrl,
  };
}

/** Every user's preferences live in Knock's `default` preference set. */
const PREFERENCE_SET = "default";

/** Cadence's Notification Feed is Knock's in-app feed channel type. */
const FEED_CHANNEL_TYPE = "in_app_feed";

/**
 * Cadence preferences → Knock categories. The category keys are already the
 * Knock workflow category keys.
 */
function knockCategories(preferences: NotificationPreferences) {
  return Object.fromEntries(
    notificationCategories.map((category) => [
      category,
      { channel_types: { [FEED_CHANNEL_TYPE]: preferences[category] } },
    ])
  );
}

function isNotFound(error: unknown) {
  return (error as { status?: unknown } | null)?.status === 404;
}

/** `knock` is for tests to hand in a stand-in client. */
export function knockNotifications(
  config: KnockConfig,
  knock: Knock = new Knock({ apiKey: config.secretKey })
): Notifications {
  return {
    async notify({ kind, recipients, sender, data, idempotencyKey }) {
      if (recipients.length === 0) return;
      await knock.workflows.trigger(
        WORKFLOW_KEYS[kind],
        {
          recipients: recipients.map(knockUser),
          actor: sender ? knockUser(sender) : null,
          // `kind` travels with the data so the browser can write the row.
          data: { kind, ...data },
        },
        { idempotencyKey }
      );
    },

    async syncUser(person) {
      const { id, ...identity } = knockUser(person);
      await knock.users.update(id, identity);

      // Setting preferences replaces the whole set, so write the defaults
      // only when the user has none of Cadence's categories: never overwrite
      // their own choices. Keys Cadence doesn't use don't count.
      const existing = await knock.users
        .getPreferences(id, PREFERENCE_SET)
        .catch((error: unknown) => {
          if (isNotFound(error)) return null;
          throw error;
        });
      const categories = existing?.categories ?? {};
      if (notificationCategories.some((category) => category in categories)) {
        return;
      }
      await knock.users.setPreferences(id, PREFERENCE_SET, {
        categories: knockCategories(defaultNotificationPreferences),
      });
    },

    // Finds the messages by their trigger data. `commentId` sits at the top
    // level of `data` as a number, and the filter must use a number too: Knock
    // doesn't match the string "12" against 12.
    async archiveForComment(commentId) {
      const messageIds: string[] = [];
      for await (const message of knock.messages.list({
        trigger_data: JSON.stringify({ commentId }),
      })) {
        if (!message.archived_at) messageIds.push(message.id);
      }
      // An empty id list is a 422.
      if (messageIds.length === 0) return;
      await knock.messages.batch.archive({ message_ids: messageIds });
    },

    async signUserToken(userId) {
      const userToken = await signUserToken(String(userId), {
        signingKey: config.signingKey,
        expiresInSeconds: USER_TOKEN_SECONDS,
      });
      return {
        userId,
        userToken,
        publicKey: config.publicKey,
        channelId: config.feedChannelId,
      };
    },
  };
}

// Vite doesn't put non-VITE_ values from .env on process.env, so fall back to
// reading the file. Real environment variables win.
function readEnvFile(): Record<string, string | undefined> {
  try {
    return parseEnv(readFileSync(".env", "utf8"));
  } catch {
    return {};
  }
}

/**
 * The Knock adapter if the secret key is configured, otherwise null (the
 * caller falls back to logging). The other keys are required alongside it.
 */
export function knockNotificationsFromEnv(): Notifications | null {
  const file = readEnvFile();
  const env = (name: string) => process.env[name] || file[name] || undefined;

  const secretKey = env("KNOCK_SECRET_API_KEY");
  if (!secretKey) return null;

  const config: KnockConfig = {
    secretKey,
    publicKey: env("KNOCK_PUBLIC_API_KEY") ?? "",
    signingKey: env("KNOCK_SIGNING_KEY") ?? "",
    feedChannelId: env("KNOCK_FEED_CHANNEL_ID") ?? "",
  };
  const missing = Object.entries(config)
    .filter(([, value]) => !value)
    .map(([key]) => key);
  if (missing.length > 0) {
    throw new Error(
      `KNOCK_SECRET_API_KEY is set but these Knock settings are missing: ${missing.join(", ")}`
    );
  }
  return knockNotifications(config);
}
