# Knock is the one hosted vendor for Notifications

Cadence delivers Notifications through Knock, and only Knock. It was the only hosted vendor that met all our needs on its free plan: 10K messages a month, required signed (RS256) user tokens that work with the DevUI user switcher, preferences by category × channel, and a headless feed API for our own Notification Feed UI. Swapping it out later would mean redoing user-token signing, recipient sync, preferences and the feed integration.

## Considered Options

- **MagicBell**: has native VAPID web push, but only 1K deliveries a month free, then $249/mo. Web push is just an extra opt-in channel, so it shouldn't pick the vendor.
- **Courier**: runner-up, with pay-as-you-go pricing at $0.005/send and scoped JWTs. It's the fallback if we outgrow Knock's free plan.
- **Novu Cloud**: feed auth is a static HMAC that never expires, and it has no preference categories.
- **SuprSend**: category preferences only on the $250/mo Business plan.

## Consequences

- If web push survives the channel decision, it goes through Firebase Cloud Messaging, which means a second signup, the Firebase SDK and a service worker.
- Knock jumps from free straight to $250/mo (Starter, 50K messages). That's an accepted risk given the low-volume catalogue, with Courier as the exit.
- Knock's built-in "Knock (testing only)" email channel only reaches members of our Knock account (100 emails a month), so production email needs a separate provider.
