import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { RequestRoomEntry } from "@/components/site/RequestRoom";
import { BRAND, localeFromSearch } from "@/lib/site";
import { useAppBack } from "@/lib/use-app-back";
import { PRIVATE_TITLE } from "@/lib/locales/seo";

export const Route = createFileRoute("/request-room/")({
  head: ({ match }) => ({
    meta: [
      {
        title: `${PRIVATE_TITLE.requestRoom[localeFromSearch(match.search)]} — ${BRAND.name}`,
      },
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
