// PROTOTYPE — throwaway. Variant C's full-page Notification Feed. The feed
// itself lives in the app layout and comes down through the Outlet context.
import { useOutletContext } from "react-router";
import { VariantCPage, type Feed } from "~/components/notification-feed.prototype";

export default function NotificationsPrototype() {
  const { feed, variant } = useOutletContext<{ feed: Feed; variant: string }>();
  if (variant !== "C") {
    return (
      <div className="p-10 text-muted-foreground">
        This page only exists in variant C. Use the switcher at the bottom.
      </div>
    );
  }
  return <VariantCPage feed={feed} />;
}
