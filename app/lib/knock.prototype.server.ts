// PROTOTYPE — throwaway. Answers "What does the Notification Feed look like in
// Cadence?" against the real Knock Development environment. Not production
// code: no tests, minimal error handling. Lives on the prototype branch only.
import { createSign } from "node:crypto";
import type { NotificationData } from "./notification-types.prototype";

export type { NotificationData };

if (!process.env.KNOCK_SECRET_API_KEY) {
  try {
    process.loadEnvFile(".env");
  } catch {}
}

const KNOCK_API = "https://api.knock.app/v1";
export const PROTOTYPE_WORKFLOW_KEY = "cadence-prototype-notification";

function b64url(input: Buffer | string) {
  return Buffer.from(input).toString("base64url");
}

// RS256 user token, `sub` = Cadence user id. Knock checks it against the
// public half of the signing key; mandatory once Enhanced security is on.
function signUserToken(userId: number) {
  const pem = Buffer.from(process.env.KNOCK_SIGNING_KEY ?? "", "base64").toString("utf8");
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = b64url(JSON.stringify({ sub: String(userId), iat: now, exp: now + 60 * 60 }));
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${payload}`);
  return `${header}.${payload}.${signer.sign(pem).toString("base64url")}`;
}

export type KnockClientConfig = {
  userId: string;
  userToken: string;
  publicKey: string;
  feedChannelId: string;
};

export function getKnockClientConfig(userId: number): KnockClientConfig | null {
  const publicKey = process.env.KNOCK_PUBLIC_API_KEY;
  const feedChannelId = process.env.KNOCK_FEED_CHANNEL_ID;
  if (!publicKey || !feedChannelId || !process.env.KNOCK_SIGNING_KEY) return null;
  return { userId: String(userId), userToken: signUserToken(userId), publicKey, feedChannelId };
}

export async function triggerPrototypeNotification(
  recipient: { id: number; name: string; email: string },
  actor: { id: number; name: string } | null,
  data: NotificationData
) {
  const res = await fetch(`${KNOCK_API}/workflows/${PROTOTYPE_WORKFLOW_KEY}/trigger`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.KNOCK_SECRET_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      recipients: [{ id: String(recipient.id), name: recipient.name, email: recipient.email }],
      actor: actor ? { id: String(actor.id), name: actor.name } : undefined,
      data,
    }),
  });
  if (!res.ok) {
    throw new Error(`Knock trigger failed: ${res.status} ${await res.text()}`);
  }
  return res.json();
}
