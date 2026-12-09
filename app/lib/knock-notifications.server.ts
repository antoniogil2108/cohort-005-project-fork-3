import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import Knock, { signUserToken } from "@knocklabs/node";
import {
  defaultNotificationPreferences,
  notificationCategories,
  type NotificationChannel,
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

/** Every person's preferences live in Knock's `default` preference set. */
const PREFERENCE_SET = "default";

type KnockPreferenceSet = Awaited<ReturnType<Knock["users"]["getPreferences"]>>;
/** A category's value in a Knock preference set. */
type KnockCategorySetting = NonNullable<KnockPreferenceSet["categories"]>[string];
type KnockChannelType = keyof NonNullable<
  Exclude<KnockCategorySetting, boolean>["channel_types"]
>;

/** Cadence channel → Knock channel type. */
const CHANNEL_TYPES: Record<NotificationChannel, KnockChannelType> = {
  feed: "in_app_feed",
};
const FEED_CHANNEL_TYPE = CHANNEL_TYPES.feed;

/**
 * Whether a category is on for a channel type. Knock treats a category with
 * no setting for that channel type as on, and so does a conditional setting
 * here (Cadence never writes one).
 */
function isOn(setting: KnockCategorySetting, channelType: KnockChannelType) {
  if (typeof setting === "boolean") return setting;
  const value = setting.channel_types?.[channelType];
  return typeof value === "boolean" ? value : true;
}

/** `setting` with one channel type turned on or off, keeping the rest. */
function withChannelType(
  setting: KnockCategorySetting | undefined,
  channelType: KnockChannelType,
  enabled: boolean
): KnockCategorySetting {
  if (setting === undefined || typeof setting === "boolean") {
    return { channel_types: { [channelType]: enabled } };
  }
  return {
    ...setting,
    channel_types: { ...setting.channel_types, [channelType]: enabled },
  };
}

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
  return (
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    error.status === 404
  );
}

/** `knock` is for tests to hand in a stand-in client. */
export function knockNotifications(
  config: KnockConfig,
  knock: Knock = new Knock({ apiKey: config.secretKey })
): Notifications {
  /** The person's `default` set, or null when Knock doesn't know them. */
  async function readPreferenceSet(id: string) {
    return knock.users.getPreferences(id, PREFERENCE_SET).catch((error: unknown) => {
      if (isNotFound(error)) return null;
      throw error;
    });
  }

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
      // only when the person has none of Cadence's categories: never overwrite
      // their own choices. Keys Cadence doesn't use don't count.
      const existing = await readPreferenceSet(id);
      const categories = existing?.categories ?? {};
      if (notificationCategories.some((category) => category in categories)) {
        return;
      }
      await knock.users.setPreferences(id, PREFERENCE_SET, {
        categories: knockCategories(defaultNotificationPreferences),
      });
    },

    async getPreferences(userId) {
      const categories = (await readPreferenceSet(String(userId)))?.categories ?? {};
      const preferences = { ...defaultNotificationPreferences };
      for (const category of notificationCategories) {
        const setting = categories[category];
        if (setting !== undefined) {
          preferences[category] = isOn(setting, FEED_CHANNEL_TYPE);
        }
      }
      return preferences;
    },

    // Setting preferences replaces the whole set, so read it and write it back
    // with the one change. Cadence's categories the person has no setting for
    // are written as their defaults, so a missing Enrollments doesn't read as
    // on in Knock. Everything else in the set is kept as it was.
    async setPreference(userId, category, channel, enabled) {
      const id = String(userId);
      const existing: Partial<KnockPreferenceSet> =
        (await readPreferenceSet(id)) ?? {};
      const categories: Record<string, KnockCategorySetting> = {
        ...knockCategories(defaultNotificationPreferences),
        ...existing.categories,
      };
      categories[category] = withChannelType(
        categories[category],
        CHANNEL_TYPES[channel],
        enabled
      );
      await knock.users.setPreferences(id, PREFERENCE_SET, {
        categories,
        channel_types: existing.channel_types,
        channels: existing.channels,
        workflows: existing.workflows,
        commercial_subscribed: existing.commercial_subscribed,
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
