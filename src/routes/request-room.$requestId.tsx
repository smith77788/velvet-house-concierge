import { createFileRoute } from "@tanstack/react-router";
import { RequestRoom } from "@/components/site/RequestRoom";
import { BRAND } from "@/lib/site";

export const Route = createFileRoute("/request-room/$requestId")({
  head: () => ({
    meta: [
      { title: `Private Request Room — ${BRAND.name}` },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: RequestRoomRoute,
});

function RequestRoomRoute() {
  const { requestId } = Route.useParams();
  return <RequestRoom requestId={requestId} />;
}
