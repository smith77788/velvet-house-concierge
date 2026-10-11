// Responsive photo URLs. Locally stored uploads (/uploads/<name>) can be
// requested at a smaller width (`?w=480`); the server resizes once and caches.
// Absolute URLs added from the admin panel are left untouched.

/**
 * Widths the server will produce. Each one is a file on the volume, but the
 * steps matter: a catalogue card on a 3x iPhone needs ~600 px, and without a
 * 720 step it downloaded the 960 copy (about twice the bytes on mobile data).
 * No larger step: a full-screen photo on a phone would jump to it and load
 * far slower on mobile data for little visible gain.
 */
export const IMAGE_WIDTHS = [480, 720, 960] as const;
export type ImageWidth = (typeof IMAGE_WIDTHS)[number];

const isLocal = (url: string) => url.startsWith("/uploads/");
// Closed-catalogue photos carry a signature (?t=…): keep it and add the width.
const withWidth = (url: string, w: number) => `${url}${url.includes("?") ? "&" : "?"}w=${w}`;

/** URL of the photo at `width` px wide (the original for external URLs). */
export function photoSrc(url: string, width: ImageWidth): string {
  return isLocal(url) ? withWidth(url, width) : url;
}

/** `srcset` for a local upload, or undefined so the browser uses `src`. */
export function photoSrcSet(url: string): string | undefined {
  return isLocal(url)
    ? IMAGE_WIDTHS.map((w) => `${withWidth(url, w)} ${w}w`).join(", ")
    : undefined;
}
