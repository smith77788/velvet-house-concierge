// Responsive photo URLs. Locally stored uploads (/uploads/<name>) can be
// requested at a smaller width (`?w=480`); the server resizes once and caches.
// Absolute URLs added from the admin panel are left untouched.

/**
 * Widths the server will produce. Each one is a file on the volume, but the
 * steps matter: a catalogue card on a 3x iPhone needs ~600 px, and without a
 * 720 step it downloaded the 960 copy (about twice the bytes on mobile data).
 * No larger step: a full-screen photo on a phone would jump to it and load
 * far slower on mobile data for little visible gain. The 360 step is for the
 * small pictures: list-view cards (112–160 px) and round "recently viewed"
 * chips, which otherwise pulled the 480 copy, about twice the bytes.
 */
export const IMAGE_WIDTHS = [360, 480, 720, 960, 1440] as const;
export type ImageWidth = (typeof IMAGE_WIDTHS)[number];

const isLocal = (url: string) => {
  if (!url.startsWith("/uploads/")) return false;
  const file = url.slice("/uploads/".length).split(/[?#]/, 1)[0];
  return Boolean(file) && !file.startsWith(".") && !file.includes("/") && !file.includes("\\");
};
// Closed-catalogue photos carry a signature (?t=…): keep it and add the width.
const withWidth = (url: string, w: number) => {
  const hashAt = url.indexOf("#");
  const base = hashAt === -1 ? url : url.slice(0, hashAt);
  const hash = hashAt === -1 ? "" : url.slice(hashAt);
  return `${base}${base.includes("?") ? "&" : "?"}w=${w}${hash}`;
};

/** URL of the photo at `width` px wide (the original for external URLs). */
export function photoSrc(url: string, width: ImageWidth): string {
  return isLocal(url) ? withWidth(url, width) : url;
}

/**
 * `srcset` for a local upload, or undefined so the browser uses `src`. Up to
 * 960 px by default: on a 3x phone a full-width card would otherwise pick the
 * much heavier 1440 copy. The full-screen viewer asks for 1440.
 */
export function photoSrcSet(url: string, max: ImageWidth = 960): string | undefined {
  return isLocal(url)
    ? IMAGE_WIDTHS.filter((w) => w <= max)
        .map((w) => `${withWidth(url, w)} ${w}w`)
        .join(", ")
    : undefined;
}

const markLoaded = (el: HTMLImageElement, how: "fade" | "instant") => {
  if (!el.dataset.loaded) el.dataset.loaded = how;
};

/**
 * Spread onto an <img> to fade it in once its bytes arrive instead of popping
 * in line by line (styles: img[data-fade]). A photo already decoded when React
 * attaches (server-rendered, cached) is shown at once, without the fade.
 */
export const fadeIn = {
  "data-fade": "",
  ref: (el: HTMLImageElement | null) => {
    if (el?.complete) markLoaded(el, "instant");
  },
  onLoad: (e: { currentTarget: HTMLImageElement }) => markLoaded(e.currentTarget, "fade"),
  onError: (e: { currentTarget: HTMLImageElement }) => markLoaded(e.currentTarget, "instant"),
};
