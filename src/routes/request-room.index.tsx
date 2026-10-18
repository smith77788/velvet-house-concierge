import { createFileRoute } from "@tanstack/react-router";
import { RequestRoomEntry } from "@/components/site/RequestRoom";
import { BRAND, localeFromSearch } from "@/lib/site";

export const Route = createFileRoute("/request-room/")({
  head: ({ match }) => ({
    meta: [
      { title: `Private Request Room — ${BRAND.name}` },
      { name: "robots", content: "noindex, nofollow" },
      { name: "content-language", content: localeFromSearch(match.search) },
    ],
  }),
  component: RequestRoomEntry,
});
