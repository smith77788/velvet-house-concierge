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
  catalogue: "src/routes/profiles.index.tsx",
  profile: "src/routes/profiles.$id.tsx",
};
const source = Object.fromEntries(
  await Promise.all(Object.entries(files).map(async ([key, file]) => [key, await readFile(resolve(root, file), "utf8")])),
);
const failures = [];
const check = (condition, message) => {
  if (!condition) failures.push(message);
};

check(source.styles.includes(":focus-visible"), "styles must define a visible focus indicator");
check(source.styles.includes("prefers-reduced-motion: reduce"), "styles must honor prefers-reduced-motion");
check(source.styles.includes("scroll-behavior: auto"), "reduced motion must disable smooth scrolling");
check(source.styles.includes("cta-safe"), "styles must retain the Telegram safe-area hook");
check(source.root.includes("dir={meta.dir}"), "root document must apply locale direction");
check(source.root.includes("<main"), "root layout must expose a main landmark");
check(source.gallery.includes('aria-live="polite"'), "gallery status must be announced politely");
check(source.gallery.includes("ArrowLeft") && source.gallery.includes("ArrowRight"), "gallery must support keyboard arrows");
check(source.gallery.includes("prefersReducedMotion"), "gallery scrolling must honor reduced motion");
check(source.calendar.includes('aria-live="polite"'), "calendar month changes must be announced politely");
check(source.calendar.includes("w-11 h-11"), "calendar navigation controls must retain 44px touch targets");
check(source.catalogue.includes('aria-live="polite"') && source.catalogue.includes('aria-atomic="true"'), "catalogue updates must expose an atomic live region");
check(source.profile.includes("cta-safe"), "profile sticky CTA must use the safe-area hook");

const positiveTabIndexes = Object.entries(source).flatMap(([file, text]) =>
  [...text.matchAll(/tabIndex\s*=\s*\{?(\d+)\}?/g)].map((match) => `${file}: ${match[1]}`),
);
check(positiveTabIndexes.length === 0, `positive tabindex values found: ${positiveTabIndexes.join(", ")}`);

if (failures.length) {
  console.error(failures.map((failure) => `FAIL ${failure}`).join("\n"));
  process.exitCode = 1;
} else {
  console.log(`Static accessibility gate passed for ${Object.keys(files).length} owned source files.`);
}
