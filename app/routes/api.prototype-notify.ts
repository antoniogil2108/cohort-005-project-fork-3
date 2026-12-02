// PROTOTYPE — throwaway. Sends one random catalogue Notification to the user
// the DevUI has selected, through the real Knock workflow, so badge and
// unread behaviour can be watched live.
import type { Route } from "./+types/api.prototype-notify";
import { eq } from "drizzle-orm";
import { db } from "~/db";
import { users } from "~/db/schema";
import { getCurrentUserId } from "~/lib/session";
import { triggerPrototypeNotification } from "~/lib/knock.prototype.server";
import { randomSampleFor } from "~/lib/notification-samples.prototype.server";

export async function action({ request }: Route.ActionArgs) {
  const userId = await getCurrentUserId(request);
  if (!userId) throw new Response("Select a user from the DevUI panel", { status: 401 });
  const user = db.select().from(users).where(eq(users.id, userId)).get()!;
  const s = randomSampleFor({ id: user.id, name: user.name, email: user.email });
  try {
    await triggerPrototypeNotification(s.recipient, s.actor, s.data);
    return { ok: true as const, kind: s.data.kind };
  } catch (e) {
    return { ok: false as const, error: String(e) };
  }
}
