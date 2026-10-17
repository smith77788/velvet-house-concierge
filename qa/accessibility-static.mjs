// Deterministic source-level accessibility gate for environments without a browser.
// Usage: node qa/accessibility-static.mjs
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const root = resolve(process.cwd());
const files = {
  styles: "src/styles.css",
  root: "src/routes/__root.tsx",
  gallery: "src/components/site/ProfileGallery.tsx",
  calendar: "src/components/site/AvailabilityCalendar.tsx",
  tabBar: "src/components/site/TabBar.tsx",
  appShell: "src/components/site/AppShell.tsx",
  catalogue: "src/routes/profiles.index.tsx",
  home: "src/routes/index.tsx",
  profile: "src/routes/profiles.$id.tsx",
  match: "src/routes/match.tsx",
  chats: "src/routes/chats.$id.tsx",
  premium: "src/routes/premium.tsx",
  admin: "src/routes/admin.tsx",
};
const source = Object.fromEntries(
  await Promise.all(
    Object.entries(files).map(async ([key, file]) => [
      key,
      await readFile(resolve(root, file), "utf8"),
    ]),
  ),
);
const failures = [];
const check = (condition, message) => {
  if (!condition) failures.push(message);
};

check(source.styles.includes(":focus-visible"), "styles must define a visible focus indicator");
check(
  source.styles.includes("prefers-reduced-motion: reduce"),
  "styles must honor prefers-reduced-motion",
);
check(
  source.styles.includes("scroll-behavior: auto"),
  "reduced motion must disable smooth scrolling",
);
check(source.styles.includes("cta-safe"), "styles must retain the Telegram safe-area hook");
check(
  source.styles.includes("env(safe-area-inset-bottom"),
  "styles must account for the bottom safe-area inset",
);
check(
  source.styles.includes(".tabbar-spacer"),
  "styles must reserve space below fixed bottom navigation",
);
check(source.root.includes("dir={meta.dir}"), "root document must apply locale direction");
check(
  source.appShell.includes("<main") || source.root.includes("<main"),
  "root layout must expose a main landmark",
);
check(
  source.root.includes("bottomBar={bottomBar}") &&
    source.root.includes("shouldRenderTabBar(pathname)") &&
    source.root.includes("ErrorComponent"),
  "root shell must render conditional bottom navigation and route error state",
);
check(source.gallery.includes('aria-live="polite"'), "gallery status must be announced politely");
check(
  source.gallery.includes("ArrowLeft") && source.gallery.includes("ArrowRight"),
  "gallery must support keyboard arrows",
);
check(
  source.gallery.includes("prefersReducedMotion"),
  "gallery scrolling must honor reduced motion",
);
check(
  source.calendar.includes('aria-live="polite"'),
  "calendar month changes must be announced politely",
);
check(
  source.calendar.includes("w-11 h-11"),
  "calendar navigation controls must retain 44px touch targets",
);
check(
  source.catalogue.includes('aria-live="polite"') &&
    source.catalogue.includes('aria-atomic="true"'),
  "catalogue updates must expose an atomic live region",
);
check(
  source.catalogue.includes('aria-busy="true"') &&
    source.catalogue.includes("catalog.empty.title") &&
    source.catalogue.includes("error.retry"),
  "catalogue must cover loading, empty, and retryable error states",
);
check(
  source.home.includes("mini-profile-skeleton") &&
    source.home.includes("aria-busy") &&
    source.home.includes("error.retry"),
  "home must cover loading and retryable error states",
);
check(
  source.tabBar.includes("data-tabbar") && source.tabBar.includes('aria-label={t("nav.primary")}'),
  "bottom navigation must have a named landmark",
);
check(
  source.tabBar.includes('aria-current={active ? "page" : undefined}'),
  "bottom navigation must expose the active page",
);
check(source.profile.includes("cta-safe"), "profile sticky CTA must use the safe-area hook");
check(source.profile.includes('aria-busy="true"'), "profile must expose its loading state");
check(
  source.appShell.includes("safe-area-inset-top") &&
    source.appShell.includes("safe-area-inset-bottom"),
  "app shell must account for both Telegram safe-area edges",
);
check(
  source.match.includes("IntentCapsuleOnboarding") && source.match.includes("onCityReady"),
  "match flow must project the private brief into its filters",
);
check(
  source.chats.includes("ManagerChatThread"),
  "conversation route must retain manager chat access",
);
check(source.premium.includes("getClubState"), "premium route must load paid-access state");
check(source.admin.includes("rememberAdmin"), "admin route must retain its access boundary");

const token = (name) => source.styles.match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, "i"))?.[1];
const luminance = (hex) => {
  const channels = [0, 2, 4].map(
    (offset) => Number.parseInt(hex.slice(offset + 1, offset + 3), 16) / 255,
  );
  const linear = channels.map((channel) =>
    channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
};
const contrast = (foreground, background) => {
  const light = Math.max(luminance(foreground), luminance(background));
  const dark = Math.min(luminance(foreground), luminance(background));
  return (light + 0.05) / (dark + 0.05);
};
const paper = token("paper");
const ink = token("ink");
const brand = token("brand");
check(
  Boolean(paper && ink && brand),
  "contrast tokens --paper, --ink and --brand must be six-digit hex colors",
);
if (paper && ink && brand) {
  check(
    contrast(ink, paper) >= 4.5,
    `--ink/--paper contrast is below AA: ${contrast(ink, paper).toFixed(2)}:1`,
  );
  check(
    contrast(brand, paper) >= 4.5,
    `--brand/--paper contrast is below AA: ${contrast(brand, paper).toFixed(2)}:1`,
  );
}

const positiveTabIndexes = Object.entries(source).flatMap(([file, text]) =>
  [...text.matchAll(/tabIndex\s*=\s*\{?(\d+)\}?/g)].map((match) => `${file}: ${match[1]}`),
);
check(
  positiveTabIndexes.length === 0,
  `positive tabindex values found: ${positiveTabIndexes.join(", ")}`,
);

if (failures.length) {
  console.error(failures.map((failure) => `FAIL ${failure}`).join("\n"));
  process.exitCode = 1;
} else {
  console.log(
    `Static accessibility gate passed for ${Object.keys(files).length} owned source files.`,
  );
}
