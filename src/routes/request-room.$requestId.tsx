import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { RequestRoom } from "@/components/site/RequestRoom";
import { BRAND, localeFromSearch } from "@/lib/site";
import { useAppBack } from "@/lib/use-app-back";
import { PRIVATE_TITLE } from "@/lib/locales/seo";

export const Route = createFileRoute("/request-room/$requestId")({
  head: ({ match }) => ({
    meta: [
      {
        title: `${PRIVATE_TITLE.requestRoom[localeFromSearch(match.search)]} — ${BRAND.name}`,
      },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: RequestRoomRoute,
});

function RequestRoomRoute() {
  const { requestId } = Route.useParams();
  const nav = useNavigate();
  // Usually opened from a bot message; the guest's requests live in the profile.
  useAppBack(() => nav({ to: "/me" }));
  return <RequestRoom requestId={requestId} />;
}
