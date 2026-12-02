// PROTOTYPE — throwaway. Sends the sample catalogue Notifications through the
// real Knock Development environment so the Notification Feed variants have data.
//   npx tsx scripts/prototype-notifications-seed.ts
import { triggerPrototypeNotification } from "../app/lib/knock.prototype.server";
import { seedSamples } from "../app/lib/notification-samples.prototype.server";

for (const s of seedSamples) {
  await triggerPrototypeNotification(s.recipient, s.actor, s.data);
  console.log(`→ ${s.recipient.name.padEnd(18)} ${s.data.kind}`);
  // Knock orders the feed by insertion time; keep them apart.
  await new Promise((r) => setTimeout(r, 400));
}
console.log(`\nSent ${seedSamples.length} Notifications. Switch users in the DevUI to see each feed.`);
