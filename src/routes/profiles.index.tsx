import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Fragment, lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  Heart,
  LayoutGrid,
  List,
  RectangleVertical,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import {
  filterProfiles,
  isPlaceholderProfile,
  swapKeyboardLayout,
  type ProfileRow,
} from "@/lib/profiles";
import { sortByPriceGuide } from "@/lib/price-guide";
import { useCatalog } from "@/lib/useCatalog";
import { useProgressiveList } from "@/lib/progressive-list";
import { ProfileCard, ProfileCardSkeleton, type CardLayout } from "@/components/site/ProfileCard";
import { SectionTitle } from "@/components/site/SectionTitle";
import { CITIES, LANGUAGES, getCity, cityName, languageLabel } from "@/lib/cities";
import { profileMatchesCity } from "@/lib/profile-locations";
import { useI18n } from "@/lib/i18n";
import { MoreLinks } from "@/components/site/MoreLinks";
import { haptic } from "@/lib/telegram";
import { NearMeButton } from "@/components/site/NearMeButton";
import { useFavorites } from "@/lib/favorites";
import { useRecentlyViewed } from "@/lib/recently-viewed";
import { useViewPref } from "@/lib/useViewPref";
import {
  hasRecommendationSignals,
  rankProfiles,
  type RecommendationContext,
} from "@/lib/recommendations";
import { useMemberProfile } from "@/lib/useMemberProfile";
import { removeSearch, saveSearch, useSavedSearches, type SavedSearch } from "@/lib/saved-searches";
import { localeFromSearch, seo } from "@/lib/site";
import { onRadioGroupKeyDown, radioTabIndex } from "@/lib/radio-group";
import { SEO_COPY } from "@/lib/locales/seo";
import { useQuery } from "@tanstack/react-query";
import { busyProfilesOn } from "@/lib/calendar.server";
import {
  addDays,
  CALENDAR_HORIZON_DAYS,
  formatDay,
  inHorizon,
  isDayKey,
  todayKey,
} from "@/lib/calendar";
import { getInitData } from "@/lib/telegram";
import { rememberCatalogExit, rememberCatalogOrder } from "@/lib/catalog-return";
import { ConciergeControlTower } from "@/components/site/ConciergeControlTower";
import { ForYouStrip } from "@/components/site/ForYouStrip";
import { PremiumAccessPromo } from "@/components/site/PremiumAccessPromo";
import type { ConciergeControlTowerResult } from "@/server/concierge-control-tower";
import type { SmartSearchFilters } from "@/server/smart-search";

// The mobile filter sheet (vaul + Radix) is fetched on demand, not with the page.
const loadFilterSheet = () => import("@/components/site/FilterSheet");
const FilterSheet = lazy(loadFilterSheet);

/**
 * Shareable catalogue state: every filter lives in the URL
 * (?city=moscow&speaks=Английский&q=…; `lang` is the site language), so a link reproduces the selection and
 * coming back from a profile finds the catalogue exactly as it was left.
 */
type CatalogSearch = {
  city?: string;
  age?: AgeBand;
  height?: HeightBand;
  q?: string;
  speaks?: string;
  avail?: "available" | "limited" | "unavailable";
  travel?: true;
  date?: string;
  fav?: true;
  sort?: "recommended" | "price";
};

const AVAIL_VALUES = ["available", "limited", "unavailable"] as const;

/** Age and height bands: the two parameters guests filter by first. */
const AGE_BANDS = {
  "18-22": { min: 18, max: 22 },
  "23-27": { min: 23, max: 27 },
  "28+": { min: 28, max: 99 },
} as const;
const HEIGHT_BANDS = {
  "-165": { min: 0, max: 164 },
  "165-171": { min: 165, max: 171 },
  "172+": { min: 172, max: 250 },
} as const;
type AgeBand = keyof typeof AGE_BANDS;
type HeightBand = keyof typeof HEIGHT_BANDS;

const PARAM_COPY = {
  ru: {
    age: "Возраст",
    anyAge: "Любой возраст",
    height: "Рост",
    anyHeight: "Любой рост",
    cm: "см",
    upTo: "до",
  },
  en: {
    age: "Age",
    anyAge: "Any age",
    height: "Height",
    anyHeight: "Any height",
    cm: "cm",
    upTo: "under",
  },
  ar: {
    age: "العمر",
    anyAge: "أي عمر",
    height: "الطول",
    anyHeight: "أي طول",
    cm: "سم",
    upTo: "أقل من",
  },
} as const;

function heightBandLabel(band: HeightBand, locale: string) {
  const c = PARAM_COPY[locale as keyof typeof PARAM_COPY] ?? PARAM_COPY.en;
  if (band === "-165") return `${c.upTo} 165 ${c.cm}`;
  return `${band.replace("-", "–")} ${c.cm}`;
}

const NOTHING_LEFT: Record<string, string> = {
  ru: "Ничего не найдено · сбросить фильтры",
  en: "Nothing found · reset filters",
  ar: "لا نتائج · إعادة ضبط الفلاتر",
};

const CLEAR_SEARCH: Record<string, string> = {
  ru: "Очистить поиск",
  en: "Clear search",
  ar: "مسح البحث",
};

function parseCatalogSearch(search: Record<string, unknown>): CatalogSearch {
  const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
  const flag = (v: unknown) => v === true || v === "1" || v === 1 || v === "true";
  const out: CatalogSearch = {};
  const city = str(search.city);
  if (city && getCity(city)) out.city = city;
  const age = str(search.age);
  if (age in AGE_BANDS) out.age = age as AgeBand;
  const height = str(search.height);
  if (height in HEIGHT_BANDS) out.height = height as HeightBand;
  const q = str(search.q).slice(0, 80);
  if (q.trim()) out.q = q;
  const speaks = str(search.speaks);
  if ((LANGUAGES as readonly string[]).includes(speaks)) out.speaks = speaks;
  const avail = str(search.avail);
  if ((AVAIL_VALUES as readonly string[]).includes(avail))
    out.avail = avail as CatalogSearch["avail"];
  if (flag(search.travel)) out.travel = true;
  const date = str(search.date);
  if (isDayKey(date)) out.date = date;
  if (flag(search.fav)) out.fav = true;
  const sort = str(search.sort);
  if (sort === "recommended" || sort === "price") out.sort = sort;
  return out;
}

const COMPARE_LABEL: Record<string, string> = {
  ru: "Сравнить избранное",
  en: "Compare saved",
  ar: "قارن المحفوظات",
};

const SEARCH_HELP = {
  ru: {
    swapped: (q: string) =>
      `Показаны анкеты по запросу «${q}»: похоже, была включена другая раскладка.`,
    useIt: "Исправить запрос",
    without: "Без условия",
  },
  en: {
    swapped: (q: string) => `Showing profiles for “${q}”: the keyboard layout looked switched.`,
    useIt: "Fix the query",
    without: "Without",
  },
  ar: {
    swapped: (q: string) => `نعرض الملفات لـ «${q}»: يبدو أن لغة لوحة المفاتيح كانت مختلفة.`,
    useIt: "تصحيح البحث",
    without: "بدون",
  },
} as const;

const PRICE_SORT_LABEL: Record<string, string> = {
  ru: "Сначала доступнее",
  en: "Lowest guide price first",
  ar: "الأقل سعراً أولاً",
};

export const Route = createFileRoute("/profiles/")({
  validateSearch: parseCatalogSearch,
  head: ({ match }) =>
    seo({ ...SEO_COPY.profiles, path: "/profiles", locale: localeFromSearch(match.search) }),
  component: ProfilesPage,
});

type Option = { value: string; label: string };

const RESULT_KEYS = {
  one: "catalog.results.one",
  few: "catalog.results.few",
  many: "catalog.results.many",
  other: "catalog.results.other",
} as const;

/** Grammatically correct plural ("1 анкета / 3 анкеты / 6 анкет"). */
function resultsKey(n: number, locale: string) {
  let cat = "other";
  try {
    cat = new Intl.PluralRules(locale).select(n);
  } catch {
    /* very old engines */
  }
  return RESULT_KEYS[cat as keyof typeof RESULT_KEYS] ?? RESULT_KEYS.other;
}

function ProfilesPage() {
  const { t, locale } = useI18n();
  const nav = useNavigate();
  const searchParams = Route.useSearch();
  const patchSearch = (patch: Partial<Record<keyof CatalogSearch, unknown>>) =>
    nav({
      to: "/profiles",
      search: (prev: CatalogSearch) => {
        const next: Record<string, unknown> = { ...prev, ...patch };
        for (const k of Object.keys(next)) {
          const v = next[k];
          if (v === undefined || v === "" || v === "all" || v === false) delete next[k];
        }
        return next as CatalogSearch;
      },
      replace: true,
      resetScroll: false,
    });
  // Remember the filters when leaving, for "back" from a profile.
  const searchRef = useRef(searchParams);
  searchRef.current = searchParams;
  useEffect(() => () => rememberCatalogExit({ ...searchRef.current }), []);
  const city = searchParams.city ?? "all";
  const language = searchParams.speaks ?? "all";
  const availability = searchParams.avail ?? "all";
  const travel = !!searchParams.travel;
  const ageBand = searchParams.age ?? "all";
  const heightBand = searchParams.height ?? "all";
  const ageRange = ageBand === "all" ? undefined : AGE_BANDS[ageBand];
  const heightRange = heightBand === "all" ? undefined : HEIGHT_BANDS[heightBand];
  const paramCopy = PARAM_COPY[locale as keyof typeof PARAM_COPY] ?? PARAM_COPY.en;
  // "Free on a date": hides profiles already booked that day (from their calendars).
  // A past day (an old link or a remembered filter) means no date filter at all,
  // rather than a chip that filters nothing.
  const freeOn =
    searchParams.date && inHorizon(searchParams.date, todayKey()) ? searchParams.date : "";
  const favOnly = !!searchParams.fav;
  const sortMode = searchParams.sort === "recommended" ? "recommended" : "catalog";
  const priceSort = searchParams.sort === "price";
  // The field answers every keystroke; the address follows a moment later.
  const [search, setSearchText] = useState(searchParams.q ?? "");
  const [towerResult, setTowerResult] = useState<ConciergeControlTowerResult | null>(null);
  useEffect(() => {
    setSearchText((cur) =>
      cur.trim() === (searchParams.q ?? "").trim() ? cur : (searchParams.q ?? ""),
    );
  }, [searchParams.q]);
  useEffect(() => {
    if (search.trim() === (searchParams.q ?? "").trim()) return;
    const id = window.setTimeout(() => patchSearch({ q: search.trim() ? search : undefined }), 350);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);
  const setSearch = (v: string) => setSearchText(v);
  const setLanguage = (v: string) => patchSearch({ speaks: v });
  const setAvailability = (v: string) => patchSearch({ avail: v });
  const setAgeBand = (v: string) => patchSearch({ age: v === "all" ? undefined : v });
  const setHeightBand = (v: string) => patchSearch({ height: v === "all" ? undefined : v });
  const setTravel = (v: boolean | ((cur: boolean) => boolean)) =>
    patchSearch({ travel: (typeof v === "function" ? v(travel) : v) || undefined });
  const setFreeOn = (v: string) => patchSearch({ date: v });
  const setFavOnly = (v: boolean) => patchSearch({ fav: v || undefined });
  const setSortMode = (v: "catalog" | "recommended") =>
    patchSearch({ sort: v === "recommended" ? "recommended" : undefined });
  const setPriceSort = (v: boolean | ((cur: boolean) => boolean)) =>
    patchSearch({ sort: (typeof v === "function" ? v(priceSort) : v) ? "price" : undefined });
  const favorites = useFavorites();
  const viewedIds = useRecentlyViewed();
  const [filtersOpen, setFiltersOpen] = useState(false);
  // The sheet has no Radix trigger, so focus returns to this button on close.
  const filtersBtn = useRef<HTMLButtonElement>(null);
  // Mount the sheet only once it is wanted; phones prefetch its code when idle
  // so the first tap opens it without waiting for the network.
  const [sheetWanted, setSheetWanted] = useState(false);
  useEffect(() => {
    if (!window.matchMedia("(max-width: 767px)").matches) return;
    const id = window.setTimeout(() => void loadFilterSheet().catch(() => {}), 1500);
    return () => window.clearTimeout(id);
  }, []);
  const [view, setView] = useViewPref<CardLayout>(VIEW_KEY, "grid", VIEW_IDS);
  const { searches: savedSearches } = useSavedSearches();

  const setCity = (v: string) => patchSearch({ city: v });
  const applyControlTower = (filters: SmartSearchFilters) => {
    patchSearch({
      city: filters.citySlugs.length === 1 ? filters.citySlugs[0] : undefined,
      speaks: filters.languages.length === 1 ? filters.languages[0] : undefined,
      date:
        filters.period && filters.period.from === filters.period.to
          ? filters.period.from
          : undefined,
    });
  };

  const currentSearch = {
    search,
    city,
    language,
    availability,
    travel,
  };
  const canSaveSearch =
    !!search.trim() || city !== "all" || language !== "all" || availability !== "all" || travel;
  const saveLabel = [
    search.trim(),
    city !== "all" ? cityName(city, locale) : "",
    language !== "all" ? languageLabel(language, locale) : "",
    availability !== "all"
      ? t(`avail.${availability as "available" | "limited" | "unavailable"}`)
      : "",
    travel ? t("common.travels") : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const applySavedSearch = (saved: SavedSearch) => {
    haptic.select();
    setSearchText(saved.search);
    patchSearch({
      q: saved.search.trim() ? saved.search : undefined,
      city: saved.city,
      speaks: saved.language,
      avail: saved.availability,
      travel: saved.travel || undefined,
    });
  };

  const { profiles: all, isLoading, isError, refetch } = useCatalog();
  const today = useMemo(() => todayKey(), []);
  const { data: busyOnDay } = useQuery({
    queryKey: ["busy-on-day", freeOn],
    queryFn: () => busyProfilesOn({ data: { day: freeOn, initData: getInitData() } }),
    enabled: freeOn !== "",
    staleTime: 60_000,
  });
  const member = useMemberProfile();
  const signedMember = member.data?.signedIn ? member.data : undefined;
  const favoriteProfiles = useMemo(
    () =>
      all.filter((profile) =>
        [...favorites.ids, ...(signedMember?.client.favorites ?? [])].includes(profile.id),
      ),
    [all, favorites.ids, signedMember?.client.favorites],
  );
  const viewedProfiles = useMemo(
    () =>
      viewedIds
        .map((id) => all.find((p) => p.id === id))
        .filter((p): p is (typeof all)[number] => !!p),
    [all, viewedIds],
  );
  const recommendationContext = useMemo<RecommendationContext>(
    () => ({
      city: signedMember?.client.city,
      locale: signedMember?.client.locale ?? locale,
      about: signedMember?.client.about,
      favoriteProfiles,
      viewedProfiles,
      history: signedMember?.leads.map((lead) => ({
        profileName: lead.profile_name,
        city: lead.city,
      })),
    }),
    [favoriteProfiles, viewedProfiles, locale, signedMember?.client, signedMember?.leads],
  );
  const canRecommend = hasRecommendationSignals(recommendationContext);
  // Price guide sort, offered only when the agency has set guides.
  const hasPrices = useMemo(() => all.some((p) => p.priceGuide), [all]);
  const towerActive =
    towerResult?.query === search.trim() && towerResult.status === "ready" ? towerResult : null;
  // Typed in the wrong keyboard layout ("vjcrdf"): when the query finds nothing
  // as typed but finds profiles retyped, the catalogue shows those and says so.
  const layoutFix = useMemo(() => {
    if (towerActive || !search.trim()) return null;
    const opts = { city, language, availability, travel, age: ageRange, height: heightRange };
    if (filterProfiles(all, { ...opts, search }).length > 0) return null;
    const alt = swapKeyboardLayout(search);
    return alt && filterProfiles(all, { ...opts, search: alt }).length > 0 ? alt : null;
  }, [all, search, city, language, availability, travel, towerActive, ageRange, heightRange]);
  const ranked = useMemo(() => {
    const tower = towerActive;
    let list = filterProfiles(all, {
      search: tower ? undefined : (layoutFix ?? search),
      city,
      citySlugs: city === "all" ? tower?.filters.citySlugs : undefined,
      language,
      languages: language === "all" ? tower?.filters.languages : undefined,
      age: ageRange ?? looseAge(tower?.filters.age),
      height: heightRange,
      availability,
      travel,
    });
    if (freeOn) {
      const busy = new Set(busyOnDay ?? []);
      list = list.filter((p) => p.availability !== "unavailable" && !busy.has(p.id));
    }
    const visible = favOnly ? list.filter((p) => favorites.ids.includes(p.id)) : list;
    // Whoever cannot be booked goes to the end in every order: a guest
    // should not scroll past «Недоступна» to find someone free tonight.
    const bookableFirst = <T,>(items: T[], of: (item: T) => ProfileRow) => [
      ...items.filter((item) => of(item).availability !== "unavailable"),
      ...items.filter((item) => of(item).availability === "unavailable"),
    ];
    const plain = (rows: ProfileRow[]) =>
      bookableFirst(rows, (p) => p).map((profile) => ({ profile, explanation: undefined }));
    if (priceSort) return plain(sortByPriceGuide(visible));
    if (!canRecommend || sortMode !== "recommended") return plain(visible);
    return bookableFirst(rankProfiles(visible, recommendationContext), (item) => item.profile);
  }, [
    all,
    search,
    city,
    language,
    availability,
    travel,
    freeOn,
    busyOnDay,
    favOnly,
    favorites.ids,
    canRecommend,
    sortMode,
    recommendationContext,
    priceSort,
    towerActive,
    layoutFix,
    ageRange,
    heightRange,
  ]);
  const profiles = ranked.map((item) => item.profile);
  // A city chosen elsewhere (link, sheet, saved search) is scrolled into view.
  const quickRow = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = quickRow.current;
    const chip = row?.querySelector<HTMLElement>("[data-quick-active]");
    if (!row || !chip) return;
    const c = chip.getBoundingClientRect();
    const r = row.getBoundingClientRect();
    // Centre the chip (a plain delta, so it works the same right-to-left).
    row.scrollLeft += c.left + c.width / 2 - (r.left + r.width / 2);
  }, [city]);
  const orderKey = profiles.map((p) => p.id).join(",");
  // Lets an opened profile step to its neighbours in this very order.
  useEffect(() => {
    if (orderKey) rememberCatalogOrder(orderKey.split(","));
  }, [orderKey]);
  const shown = useProgressiveList(
    profiles.length,
    `${profiles.length}:${profiles[0]?.id ?? ""}:${view}`,
  );
  const recommendationExplanations = new Map(
    ranked.flatMap((item) =>
      item.explanation ? ([[item.profile.id, item.explanation]] as const) : [],
    ),
  );

  const reset = () => {
    haptic.select();
    setSearchText("");
    nav({
      to: "/profiles",
      search: searchParams.sort ? { sort: searchParams.sort } : {},
      replace: true,
      resetScroll: false,
    });
  };

  // Only what the catalogue actually has: a city or a language with no
  // profile would only lead to an empty screen. The chosen one always stays
  // (it may come from a shared link), and so does the full list while the
  // catalogue is still loading.
  const offered = <T extends string>(list: readonly T[], has: (v: T) => boolean, chosen: string) =>
    all.length === 0 ? list : list.filter((v) => v === chosen || has(v));
  const cityOptions: Option[] = [
    { value: "all", label: t("catalog.filter.city") },
    ...offered(
      CITIES.map((c) => c.slug),
      (slug) => all.some((p) => profileMatchesCity(p, slug)),
      city,
    ).map((slug) => ({ value: slug, label: cityName(slug, locale) })),
  ];
  const languageOptions: Option[] = [
    { value: "all", label: t("catalog.filter.lang") },
    ...offered(LANGUAGES, (l) => all.some((p) => p.languages.includes(l)), language).map((l) => ({
      value: l,
      label: languageLabel(l, locale),
    })),
  ];
  const availabilityOptions: Option[] = [
    { value: "all", label: t("catalog.filter.avail") },
    { value: "available", label: t("avail.available") },
    { value: "limited", label: t("avail.limited") },
    { value: "unavailable", label: t("avail.unavailable") },
  ];

  const ageOptions: Option[] = [
    { value: "all", label: paramCopy.anyAge },
    ...offered(
      Object.keys(AGE_BANDS) as AgeBand[],
      (band) => all.some((p) => p.age >= AGE_BANDS[band].min && p.age <= AGE_BANDS[band].max),
      ageBand,
    ).map((band) => ({ value: band, label: band.replace("-", "–") })),
  ];
  const heightOptions: Option[] = [
    { value: "all", label: paramCopy.anyHeight },
    ...offered(
      Object.keys(HEIGHT_BANDS) as HeightBand[],
      (band) =>
        all.some(
          (p) =>
            !!p.heightCm &&
            p.heightCm >= HEIGHT_BANDS[band].min &&
            p.heightCm <= HEIGHT_BANDS[band].max,
        ),
      heightBand,
    ).map((band) => ({ value: band, label: heightBandLabel(band, locale) })),
  ];

  // Active filter chips (search is visible in its own field, so not repeated).
  const chips: { key: string; label: string; clear: () => void }[] = [];
  if (city !== "all")
    chips.push({ key: "city", label: cityName(city, locale), clear: () => setCity("all") });
  if (language !== "all")
    chips.push({
      key: "lang",
      label: languageLabel(language, locale),
      clear: () => setLanguage("all"),
    });
  if (availability !== "all")
    chips.push({
      key: "avail",
      label: t(`avail.${availability as "available" | "limited" | "unavailable"}` as const),
      clear: () => setAvailability("all"),
    });
  if (ageBand !== "all")
    chips.push({
      key: "age",
      label: `${paramCopy.age} ${ageBand.replace("-", "–")}`,
      clear: () => setAgeBand("all"),
    });
  if (heightBand !== "all")
    chips.push({
      key: "height",
      label: `${paramCopy.height} ${heightBandLabel(heightBand, locale)}`,
      clear: () => setHeightBand("all"),
    });
  if (travel)
    chips.push({ key: "travel", label: t("common.travels"), clear: () => setTravel(false) });
  if (freeOn)
    chips.push({
      key: "date",
      label: `${t("catalog.freeOn")} ${formatDay(freeOn, locale)}`,
      clear: () => setFreeOn(""),
    });

  if (favOnly) chips.push({ key: "fav", label: t("fav.filter"), clear: () => setFavOnly(false) });

  const activeFilters = chips.length;

  // Nothing found: which single condition, taken away, would bring profiles
  // back ("Without: English · 4 profiles"), so the guest is one tap from results.
  const relaxations: { key: string; label: string; count: number; clear: () => void }[] = [];
  const busy = new Set(busyOnDay ?? []);
  const countWith = (o: {
    search: string;
    city: string;
    language: string;
    availability: string;
    travel: boolean;
    freeOn: string;
    age?: { min: number; max: number };
    height?: { min: number; max: number };
  }) =>
    filterProfiles(all, o).filter(
      (p) => !o.freeOn || (p.availability !== "unavailable" && !busy.has(p.id)),
    ).length;
  const now = {
    search: layoutFix ?? search,
    city,
    language,
    availability,
    travel,
    freeOn,
    age: ageRange as { min: number; max: number } | undefined,
    height: heightRange as { min: number; max: number } | undefined,
  };
  // How many profiles each sheet option would leave, the other filters kept
  // ("Moscow 2", "French 0"): the guest sees dead ends before tapping them.
  // Computed only while the sheet is open.
  const facets = (key: "city" | "language" | "availability", options: Option[]) =>
    filtersOpen && all.length > 0 && !towerActive && !favOnly
      ? Object.fromEntries(options.map((o) => [o.value, countWith({ ...now, [key]: o.value })]))
      : undefined;
  if (profiles.length === 0 && all.length > 0 && !towerActive && !favOnly) {
    const without: Record<string, Partial<typeof now>> = {
      city: { city: "all" },
      lang: { language: "all" },
      avail: { availability: "all" },
      travel: { travel: false },
      date: { freeOn: "" },
      age: { age: undefined },
      height: { height: undefined },
    };
    for (const c of chips) {
      if (!without[c.key]) continue;
      const n = countWith({ ...now, ...without[c.key] });
      if (n > 0) relaxations.push({ key: c.key, label: c.label, count: n, clear: c.clear });
    }
    if (search.trim()) {
      const n = countWith({ ...now, search: "" });
      if (n > 0)
        relaxations.push({
          key: "q",
          label: `«${search.trim()}»`,
          count: n,
          clear: () => setSearchText(""),
        });
    }
  }
  const hasAnyCriteria = activeFilters > 0 || search.trim() !== "";
  const loading = isLoading && all.length === 0;
  const countLabel = loading
    ? t("common.loading")
    : `${profiles.length} ${t(resultsKey(profiles.length, locale))}`;

  return (
    <>
      {/* On a phone the profiles start right under a short header: the
          eyebrow and lede only on wider screens. */}
      <section className="container-page pt-4 md:pt-16 pb-3 md:pb-10">
        <SectionTitle as="h1" size="xl" title={t("catalog.title")} rule={false} />
        <p className="max-md:hidden mt-6 lede max-w-[38rem]">{t("catalog.lede")}</p>
      </section>

      {/* Toolbar — sticky under the top bar */}
      <div className="sticky top-[calc(var(--topbar-h)+var(--safe-top))] z-30 surface-blur border-y border-line">
        <div className="container-page">
          <div className="flex items-center gap-3 md:gap-6 h-14 md:h-16">
            <div className="relative flex-1 xl:flex-none xl:w-56 min-w-[9rem]">
              <Search
                className="absolute start-0 top-1/2 -translate-y-1/2 w-4 h-4 text-ink-muted"
                strokeWidth={1.4}
                aria-hidden="true"
              />
              <input
                type="search"
                inputMode="search"
                enterKeyHint="search"
                autoComplete="off"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                // The address keeps 80 characters; a longer query would be cut mid-typing.
                maxLength={80}
                placeholder={t("catalog.search")}
                aria-label={t("catalog.search")}
                className="field [--field-ps:1.75rem] [--field-line:transparent] min-h-11 [&::-webkit-search-cancel-button]:hidden pe-10"
              />
              {/* One tap clears the query (iOS WebView draws no native ×). */}
              {search && (
                <button
                  type="button"
                  onClick={(e) => {
                    haptic.select();
                    setSearch("");
                    (e.currentTarget.previousElementSibling as HTMLInputElement | null)?.focus();
                  }}
                  aria-label={CLEAR_SEARCH[locale] ?? CLEAR_SEARCH.en}
                  className="absolute end-0 top-1/2 -translate-y-1/2 w-11 h-11 grid place-items-center text-ink-muted hover:text-ink"
                >
                  <X className="w-4 h-4" strokeWidth={1.5} aria-hidden="true" />
                </button>
              )}
            </div>

            {/* Desktop inline filters */}
            <div className="hidden xl:flex min-w-0 items-center gap-5 overflow-x-auto [scrollbar-width:none] py-1">
              <InlineSelect
                value={city}
                onChange={setCity}
                label={t("common.city")}
                options={cityOptions}
              />
              <InlineSelect
                value={language}
                onChange={setLanguage}
                label={t("common.language")}
                options={languageOptions}
              />
              <InlineSelect
                value={availability}
                onChange={setAvailability}
                label={t("catalog.status")}
                options={availabilityOptions}
              />
              {ageOptions.length > 2 && (
                <InlineSelect
                  value={ageBand}
                  onChange={setAgeBand}
                  label={paramCopy.age}
                  options={ageOptions}
                />
              )}
              {heightOptions.length > 2 && (
                <InlineSelect
                  value={heightBand}
                  onChange={setHeightBand}
                  label={paramCopy.height}
                  options={heightOptions}
                />
              )}
              <button
                type="button"
                aria-pressed={travel}
                onClick={() => {
                  haptic.select();
                  setTravel((v) => !v);
                }}
                className="chip"
              >
                {t("common.travels")}
              </button>
              <DateFilter value={freeOn} onChange={setFreeOn} min={today} />
            </div>

            <span
              className="hidden lg:block ms-auto meta text-ink-muted whitespace-nowrap"
              aria-live="polite"
              aria-atomic="true"
            >
              {countLabel}
            </span>

            <NearMeButton onCity={setCity} />

            {/* Mobile filter trigger */}
            <button
              ref={filtersBtn}
              type="button"
              onClick={() => {
                setSheetWanted(true);
                setFiltersOpen(true);
                haptic.tap();
              }}
              className="xl:hidden relative inline-flex items-center gap-2 h-11 ps-4 pe-4 rounded-full border border-line-strong text-[0.875rem] text-ink active:bg-paper-2"
              aria-haspopup="dialog"
              aria-expanded={filtersOpen}
              aria-label={
                activeFilters > 0
                  ? `${t("catalog.filters")}: ${activeFilters}`
                  : t("catalog.filters")
              }
            >
              <SlidersHorizontal className="w-4 h-4" strokeWidth={1.4} aria-hidden="true" />
              <span aria-hidden="true">{t("catalog.filters")}</span>
              {activeFilters > 0 && (
                <span
                  className="min-w-5 h-5 px-1 grid place-items-center rounded-full bg-brand text-paper text-[11px] tabular-nums"
                  aria-hidden="true"
                >
                  {activeFilters}
                </span>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Phones: city and status one tap away, without opening the filter sheet. */}
      {cityOptions.length > 2 && (
        <div
          ref={quickRow}
          className="lg:hidden catalog-quick-row"
          role="group"
          aria-label={t("common.city")}
        >
          <button
            type="button"
            aria-pressed={availability === "available"}
            onClick={() => {
              haptic.select();
              setAvailability(availability === "available" ? "all" : "available");
            }}
            className="chip [--chip-h:2.25rem] shrink-0 gap-1.5"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-[#7fb38a]" aria-hidden="true" />
            {t("avail.available")}
          </button>
          <span className="catalog-quick-sep" aria-hidden="true" />
          {cityOptions.map((o) => {
            const n =
              o.value === "all"
                ? all.length
                : all.filter((p) => profileMatchesCity(p, o.value)).length;
            return (
              <button
                key={o.value}
                type="button"
                aria-pressed={city === o.value}
                data-quick-active={city === o.value ? "" : undefined}
                onClick={(e) => {
                  haptic.select();
                  setCity(o.value);
                  e.currentTarget.scrollIntoView({
                    inline: "center",
                    block: "nearest",
                    behavior: "smooth",
                  });
                }}
                className="chip [--chip-h:2.25rem] shrink-0 gap-1.5"
              >
                {o.label}
                {all.length > 0 && <span className="tabular-nums opacity-60">{n}</span>}
              </button>
            );
          })}
        </div>
      )}

      <ConciergeControlTower
        query={search}
        locale={locale}
        onApply={applyControlTower}
        onResult={setTowerResult}
        textMatches={towerActive ? 0 : profiles.length}
      />

      {/* Personal discovery band (MMR): only on the open, unfiltered catalogue,
          so it guides browsing instead of fighting an active search. */}
      {!loading && !hasAnyCriteria && <ForYouStrip all={all} viewedIds={viewedIds} />}

      <section className="container-page pt-5 md:pt-6">
        {/* Result count + active chips */}
        <div className="flex flex-wrap items-center gap-2 min-h-11 mb-3 md:mb-10">
          <span
            className="lg:hidden meta text-ink-muted me-2"
            aria-live="polite"
            aria-atomic="true"
          >
            {countLabel}
          </span>
          {!favOnly && favorites.ids.length > 0 && (
            <button
              type="button"
              onClick={() => {
                haptic.select();
                setFavOnly(true);
              }}
              className="chip [--chip-h:2.25rem] gap-1.5"
            >
              <Heart
                className="w-3.5 h-3.5 fill-brand text-brand"
                strokeWidth={1.4}
                aria-hidden="true"
              />
              {t("fav.filter")}
              <span className="tabular-nums text-ink-muted">{favorites.ids.length}</span>
            </button>
          )}
          {favorites.ids.length >= 2 && (
            <Link to="/compare" onClick={() => haptic.tap()} className="chip [--chip-h:2.25rem]">
              {COMPARE_LABEL[locale] ?? COMPARE_LABEL.en}
            </Link>
          )}
          {chips.length > 0 && (
            <ul className="contents" aria-label={t("catalog.activeFilters")}>
              {chips.map((c) => (
                // Phones show city and status in the quick row above already.
                <li
                  key={c.key}
                  className={
                    cityOptions.length > 2 && (c.key === "city" || c.key === "avail")
                      ? "max-lg:hidden"
                      : undefined
                  }
                >
                  <button
                    type="button"
                    onClick={() => {
                      haptic.select();
                      c.clear();
                    }}
                    className="chip [--chip-h:2.25rem]"
                    aria-label={`${t("catalog.removeFilter")}: ${c.label}`}
                  >
                    {c.label}
                    <X className="w-3.5 h-3.5" strokeWidth={1.4} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {hasPrices && (
            <button
              type="button"
              aria-pressed={priceSort}
              onClick={() => {
                haptic.select();
                setPriceSort((v) => !v);
              }}
              className="chip [--chip-h:2.25rem]"
            >
              {PRICE_SORT_LABEL[locale] ?? PRICE_SORT_LABEL.en}
            </button>
          )}
          {canSaveSearch && (
            <button
              type="button"
              className="chip [--chip-h:2.25rem]"
              onClick={() => saveSearch(currentSearch, saveLabel)}
            >
              {locale === "ru" ? "Сохранить поиск" : locale === "ar" ? "حفظ البحث" : "Save search"}
            </button>
          )}
          <ViewSwitch value={view} onChange={setView} />
          {hasAnyCriteria && (
            <button
              type="button"
              onClick={reset}
              className="inline-flex items-center min-h-11 text-[0.875rem] text-ink-muted hover:text-ink transition-colors"
            >
              <span className="link-line">{t("catalog.resetAll")}</span>
            </button>
          )}
        </div>

        {canRecommend && (
          <div
            className="mb-4 md:mb-6 flex flex-wrap items-center gap-2"
            role="group"
            aria-label={t("catalog.sort.label")}
          >
            {canRecommend && (
              <>
                <span className="meta text-ink-muted me-1 max-md:sr-only">
                  {t("catalog.sort.label")}
                </span>
                <button
                  type="button"
                  aria-pressed={sortMode === "recommended"}
                  onClick={() => {
                    haptic.select();
                    setSortMode("recommended");
                  }}
                  className="chip [--chip-h:2.25rem] md:[--chip-h:2.5rem]"
                >
                  {t("catalog.sort.recommended")}
                </button>
                <button
                  type="button"
                  aria-pressed={sortMode === "catalog"}
                  onClick={() => {
                    haptic.select();
                    setSortMode("catalog");
                  }}
                  className="chip [--chip-h:2.25rem] md:[--chip-h:2.5rem]"
                >
                  {t("catalog.sort.catalog")}
                </button>
              </>
            )}
          </div>
        )}
        {canRecommend && sortMode === "recommended" && (
          <p className="mb-5 md:mb-8 max-w-2xl text-[12px] md:text-[13px] leading-relaxed text-ink-muted">
            {t("catalog.sort.note")}
          </p>
        )}

        {savedSearches.length > 0 && (
          <div
            className="mb-5 flex flex-wrap items-center gap-2"
            role="group"
            aria-label={t("catalog.savedSearches")}
          >
            {savedSearches.map((saved) => (
              <span
                key={saved.id}
                className="inline-flex items-center gap-1 rounded-full border border-line px-3 py-1.5 text-[12px] text-ink-muted"
              >
                <button
                  type="button"
                  onClick={() => applySavedSearch(saved)}
                  className="hover:text-ink"
                >
                  {saved.label}
                </button>
                <button
                  type="button"
                  aria-label={`${t("catalog.removeSavedSearch")}: ${saved.label}`}
                  onClick={() => removeSearch(saved.id)}
                  className="ms-1 text-ink-muted hover:text-ink"
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}

        {layoutFix && !loading && (
          <p
            className="mb-6 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-ink-2"
            role="status"
          >
            <span>{SEARCH_HELP[locale].swapped(layoutFix)}</span>
            <button
              type="button"
              onClick={() => {
                haptic.select();
                setSearchText(layoutFix);
              }}
              className="link-line text-ink"
            >
              {SEARCH_HELP[locale].useIt}
            </button>
          </p>
        )}

        {loading ? (
          <div
            className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-x-4 md:gap-x-8 gap-y-5 md:gap-y-8"
            aria-busy="true"
          >
            {Array.from({ length: 8 }).map((_, i) => (
              <ProfileCardSkeleton key={i} />
            ))}
          </div>
        ) : isError && all.length === 0 ? (
          <div className="py-16 md:py-24 border-y border-line text-center" role="alert">
            <p className="meta text-ink-muted">{t("error.eyebrow")}</p>
            <h2 className="display-sm text-ink mt-3">{t("error.title")}</h2>
            <p className="mt-3 text-[0.9375rem] text-ink-2 max-w-sm mx-auto leading-relaxed">
              {t("error.desc")}
            </p>
            <button
              type="button"
              onClick={() => {
                haptic.tap();
                void refetch();
              }}
              className="btn-primary mt-8"
            >
              {t("error.retry")}
            </button>
          </div>
        ) : profiles.length === 0 && freeOn && !favOnly ? (
          // Everyone matching is booked that day: offer the next day, any date,
          // or a free request for that very date instead of a dead end.
          <div className="py-16 md:py-24 border-y border-line text-center">
            <h2 className="display-sm text-ink">
              {t("catalog.dateEmpty.title").replace("{date}", formatDay(freeOn, locale))}
            </h2>
            <p className="mt-3 text-[0.9375rem] text-ink-2 max-w-sm mx-auto leading-relaxed">
              {t("catalog.dateEmpty.lede")}
            </p>
            <div className="mt-8 flex flex-col sm:flex-row flex-wrap gap-3 justify-center">
              <Link
                to="/contact"
                search={{ date: freeOn, ...(city !== "all" ? { city } : {}) }}
                onClick={() => haptic.tap()}
                className="btn-primary"
              >
                {t("catalog.dateEmpty.ask")}
              </Link>
              {addDays(freeOn, 1) < addDays(today, CALENDAR_HORIZON_DAYS) && (
                <button
                  type="button"
                  onClick={() => {
                    haptic.select();
                    setFreeOn(addDays(freeOn, 1));
                  }}
                  className="btn-secondary"
                >
                  {t("catalog.dateEmpty.next").replace(
                    "{date}",
                    formatDay(addDays(freeOn, 1), locale),
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  haptic.select();
                  setFreeOn("");
                }}
                className="btn-secondary"
              >
                {t("catalog.dateEmpty.any")}
              </button>
            </div>
          </div>
        ) : profiles.length === 0 ? (
          <div className="py-16 md:py-24 border-y border-line text-center">
            <h2 className="display-sm text-ink">
              {favOnly && favorites.ids.length === 0
                ? t("fav.empty.title")
                : t("catalog.empty.title")}
            </h2>
            <p className="mt-3 text-[0.9375rem] text-ink-2 max-w-sm mx-auto leading-relaxed">
              {favOnly && favorites.ids.length === 0
                ? t("fav.empty.lede")
                : t("catalog.empty.lede")}
            </p>
            {relaxations.length > 0 && (
              <ul className="mt-6 flex flex-wrap gap-2 justify-center">
                {relaxations.map((r) => (
                  <li key={r.key}>
                    <button
                      type="button"
                      onClick={() => {
                        haptic.select();
                        r.clear();
                      }}
                      className="chip [--chip-h:2.5rem] gap-1.5"
                    >
                      <X className="w-3.5 h-3.5" strokeWidth={1.4} aria-hidden="true" />
                      {SEARCH_HELP[locale].without} {r.label}
                      <span className="tabular-nums text-ink-muted">
                        · {r.count} {t(resultsKey(r.count, locale))}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-8 flex flex-col sm:flex-row gap-3 justify-center">
              {hasAnyCriteria && (
                <button type="button" onClick={reset} className="btn-secondary">
                  {t("cta.reset")}
                </button>
              )}
              {/* The request starts in the city already chosen here. */}
              <Link
                to="/contact"
                search={city !== "all" ? { city } : {}}
                onClick={() => haptic.tap()}
                className="btn-primary"
              >
                {t("cta.inquiry")}
              </Link>
            </div>
          </div>
        ) : (
          <div className={VIEW_GRID[view]}>
            {profiles.slice(0, shown.count).map((p, i) => (
              <Fragment key={p.id}>
                <ProfileCard
                  profile={p}
                  index={i}
                  headingLevel="h2"
                  layout={view}
                  sizes={VIEW_SIZES[view]}
                  recommendationReason={recommendationExplanations.get(p.id)}
                  date={freeOn || undefined}
                />
                {/* The club offer comes after the guest has seen real profiles,
                    not before them: first proof, then the paid step. */}
                {i === Math.min(CLUB_PROMO_AFTER, profiles.length) - 1 && (
                  <div className="col-span-full">
                    <div className="md:hidden">
                      <PremiumAccessPromo compact />
                    </div>
                    <div className="max-md:hidden">
                      <PremiumAccessPromo />
                    </div>
                  </div>
                )}
              </Fragment>
            ))}
          </div>
        )}
        {profiles.length > 0 && shown.hasMore && (
          <div ref={shown.sentinel} className="mt-8 flex justify-center">
            <button
              type="button"
              onClick={() => {
                haptic.tap();
                shown.more();
              }}
              className="btn-secondary"
            >
              {t("catalog.more")}
            </button>
          </div>
        )}

        {all.some((profile) => isPlaceholderProfile(profile.id)) && (
          <p className="mt-10 md:mt-14 max-w-xl text-[12px] leading-relaxed text-ink-muted">
            {t("catalog.placeholder.note")}
          </p>
        )}
      </section>

      {/* Mobile filter sheet: its code loads on first use (or when idle on phones). */}
      {sheetWanted && (
        <Suspense fallback={null}>
          <FilterSheet
            open={filtersOpen}
            onOpenChange={setFiltersOpen}
            returnFocusTo={filtersBtn}
            title={t("catalog.filters")}
            description={t("catalog.lede")}
            headerAction={
              activeFilters > 0 && (
                <button
                  type="button"
                  onClick={reset}
                  className="min-h-11 px-1 text-[0.875rem] text-ink-muted hover:text-ink"
                >
                  {t("catalog.resetAll")}
                </button>
              )
            }
            footer={
              profiles.length === 0 && hasAnyCriteria ? (
                // Nothing left: the main button resets instead of showing an empty list.
                <button
                  type="button"
                  onClick={() => {
                    haptic.tap();
                    reset();
                  }}
                  className="btn-secondary w-full"
                >
                  {NOTHING_LEFT[locale] ?? NOTHING_LEFT.en}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    haptic.tap();
                    setFiltersOpen(false);
                  }}
                  className="btn-primary w-full"
                >
                  {t("catalog.show")} · {profiles.length}
                </button>
              )
            }
          >
            <ChipGroup
              label={t("common.city")}
              value={city}
              onChange={setCity}
              options={cityOptions}
              counts={facets("city", cityOptions)}
            />
            <ChipGroup
              label={t("common.language")}
              value={language}
              onChange={setLanguage}
              options={languageOptions}
              counts={facets("language", languageOptions)}
            />
            <ChipGroup
              label={t("catalog.status")}
              value={availability}
              onChange={setAvailability}
              options={availabilityOptions}
              counts={facets("availability", availabilityOptions)}
            />
            {ageOptions.length > 2 && (
              <ChipGroup
                label={paramCopy.age}
                value={ageBand}
                onChange={setAgeBand}
                options={ageOptions}
              />
            )}
            {heightOptions.length > 2 && (
              <ChipGroup
                label={paramCopy.height}
                value={heightBand}
                onChange={setHeightBand}
                options={heightOptions}
              />
            )}
            <DateFilter value={freeOn} onChange={setFreeOn} min={today} wide />
            <label className="flex items-center justify-between gap-3 min-h-12 py-2 border-t border-line cursor-pointer">
              <span className="text-[0.9375rem] text-ink">{t("common.travels")}</span>
              <input
                type="checkbox"
                checked={travel}
                onChange={(e) => {
                  haptic.select();
                  setTravel(e.target.checked);
                }}
                className="w-5 h-5 accent-[var(--ink)]"
              />
            </label>
          </FilterSheet>
        </Suspense>
      )}

      <MoreLinks />
    </>
  );
}

/** Tap-friendly single-choice chips (radio semantics) for the mobile sheet. */
function ChipGroup({
  label,
  value,
  onChange,
  options,
  counts,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: Option[];
  /** Results each option would leave; a 0 is shown dimmed but stays tappable. */
  counts?: Record<string, number>;
}) {
  return (
    <fieldset>
      <legend className="meta text-ink-muted mb-3">{label}</legend>
      <div
        className="flex flex-wrap gap-2"
        role="radiogroup"
        aria-label={label}
        onKeyDown={onRadioGroupKeyDown}
      >
        {options.map((o, i) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={o.value === value}
            tabIndex={radioTabIndex(
              o.value === value,
              i,
              options.some((x) => x.value === value),
            )}
            onClick={() => {
              haptic.select();
              onChange(o.value);
            }}
            className={`chip [--chip-h:2.75rem] gap-1.5 ${counts?.[o.value] === 0 && o.value !== value ? "opacity-45" : ""}`}
          >
            {o.label}
            {counts && counts[o.value] !== undefined && (
              <span className="tabular-nums opacity-60">{counts[o.value]}</span>
            )}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

/** "Free on a date" picker: native date input, within the calendar horizon. */
function DateFilter({
  value,
  onChange,
  min,
  wide = false,
}: {
  value: string;
  onChange: (v: string) => void;
  min: string;
  wide?: boolean;
}) {
  const { t, locale } = useI18n();
  const field = (
    <label
      className={
        wide
          ? "flex items-center justify-between gap-3 min-h-12 py-2 border-t border-line"
          : "flex items-center gap-2 min-h-11"
      }
    >
      <span
        className={
          wide ? "text-[0.9375rem] text-ink" : "hidden lg:inline text-[0.875rem] text-ink-muted"
        }
      >
        {t("catalog.freeOn")}
      </span>
      <input
        type="date"
        aria-label={t("catalog.freeOn")}
        value={value}
        min={min}
        max={addDays(min, CALENDAR_HORIZON_DAYS - 1)}
        onChange={(e) => {
          haptic.select();
          onChange(e.target.value);
        }}
        className={`bg-transparent min-h-11 text-[0.875rem] tabular-nums cursor-pointer ${
          value ? "text-ink" : "text-ink-muted"
        }`}
      />
    </label>
  );
  if (!wide) return field;
  // Phones: the two most common answers are one tap away.
  const quick = QUICK_DAYS[locale] ?? QUICK_DAYS.en;
  return (
    <div>
      {field}
      <div className="flex gap-2 pb-3">
        {[min, addDays(min, 1)].map((day, i) => (
          <button
            key={day}
            type="button"
            aria-pressed={value === day}
            onClick={() => {
              haptic.select();
              onChange(value === day ? "" : day);
            }}
            className="chip [--chip-h:2.25rem]"
          >
            {quick[i]}
          </button>
        ))}
      </div>
    </div>
  );
}

const QUICK_DAYS: Record<string, [string, string]> = {
  ru: ["Сегодня", "Завтра"],
  en: ["Today", "Tomorrow"],
  ar: ["اليوم", "غداً"],
};

/** Quiet text-style select for the desktop toolbar. */
function InlineSelect({
  value,
  onChange,
  label,
  options,
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
  options: Option[];
}) {
  const active = value !== "all";
  return (
    <div className="relative">
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={label}
        className={`appearance-none bg-transparent min-h-11 pe-6 text-[0.875rem] cursor-pointer transition-colors ${
          active ? "text-ink" : "text-ink-muted hover:text-ink"
        }`}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <ChevronDown
        className="pointer-events-none absolute end-0 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-ink-muted"
        strokeWidth={1.4}
        aria-hidden="true"
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Catalogue view: grid · large · list                                         */
/* -------------------------------------------------------------------------- */

const VIEW_KEY = "vh_catalog_view";
const VIEW_IDS = ["grid", "large", "list"] as const;
const VIEWS: {
  id: CardLayout;
  icon: typeof LayoutGrid;
  label: "catalog.view.grid" | "catalog.view.large" | "catalog.view.list";
}[] = [
  { id: "grid", icon: LayoutGrid, label: "catalog.view.grid" },
  { id: "large", icon: RectangleVertical, label: "catalog.view.large" },
  { id: "list", icon: List, label: "catalog.view.list" },
];
/** How many profiles a guest sees before the club offer. */
const CLUB_PROMO_AFTER = 6;

const VIEW_GRID: Record<CardLayout, string> = {
  grid: "grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-x-4 md:gap-x-8 gap-y-5 md:gap-y-8",
  large: "grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-x-8 gap-y-12 md:gap-y-16",
  list: "grid lg:grid-cols-2 lg:gap-x-12 border-t border-line",
};
const VIEW_SIZES: Record<CardLayout, string> = {
  grid: "(min-width: 1280px) 25vw, (min-width: 768px) 33vw, 50vw",
  large: "(min-width: 1280px) 33vw, (min-width: 640px) 50vw, 100vw",
  list: "160px",
};

function ViewSwitch({ value, onChange }: { value: CardLayout; onChange: (v: CardLayout) => void }) {
  const { t } = useI18n();
  return (
    <div
      role="group"
      aria-label={t("catalog.view")}
      className="ms-auto inline-flex items-center rounded-full border border-line p-0.5"
    >
      {VIEWS.map(({ id, icon: Icon, label }) => {
        const on = value === id;
        return (
          <button
            key={id}
            type="button"
            aria-pressed={on}
            aria-label={t(label)}
            title={t(label)}
            onClick={() => {
              haptic.select();
              onChange(id);
            }}
            className={`relative hit-44 w-10 h-10 grid place-items-center rounded-full transition-colors duration-300 ${on ? "bg-[image:var(--gold-metal)] text-paper" : "text-ink-muted hover:text-ink"}`}
          >
            <Icon className="w-4 h-4" strokeWidth={1.4} aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}

/** "25 лет" means about 25: a single stated age widens to ±2 years. */
function looseAge(age: { min: number; max: number } | null | undefined) {
  if (!age) return undefined;
  return age.min === age.max ? { min: age.min - 2, max: age.max + 2 } : age;
}
