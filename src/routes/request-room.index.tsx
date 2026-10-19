import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { RequestRoomEntry } from "@/components/site/RequestRoom";
import { BRAND, localeFromSearch } from "@/lib/site";
import { useAppBack } from "@/lib/use-app-back";

export const Route = createFileRoute("/request-room/")({
  head: ({ match }) => ({
    meta: [
      { title: `Private Request Room — ${BRAND.name}` },
      { name: "robots", content: "noindex, nofollow" },
      { name: "content-language", content: localeFromSearch(match.search) },
    ],
  }),
  component: RequestRoomEntryRoute,
});

function RequestRoomEntryRoute() {
  const nav = useNavigate();
  useAppBack(() => nav({ to: "/" }));
  return <RequestRoomEntry />;
}
