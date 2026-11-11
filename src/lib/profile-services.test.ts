import { describe, expect, it } from "vitest";
import {
  DEFAULT_PROFILE_SERVICES,
  mergeProfileServices,
  serviceSlugFromTitle,
  toServiceContractItem,
  validateServiceCatalog,
  type EffectiveProfileService,
} from "./profile-services";

describe("profile service inheritance", () => {
  it("keeps all enabled defaults for a new profile", () => {
    const result = mergeProfileServices(DEFAULT_PROFILE_SERVICES, []);
    expect(result.map((service) => service.slug)).toEqual([
      "social-companionship",
      "business-events",
      "private-events",
      "travel-by-arrangement",
      "lifestyle-concierge",
    ]);
    expect(result.every((service) => service.source === "default")).toBe(true);
  });

  it("allows a selected profile to exclude and override a service without changing defaults", () => {
    const result = mergeProfileServices(DEFAULT_PROFILE_SERVICES, [
      { slug: "travel-by-arrangement", mode: "exclude" },
      {
        slug: "social-companionship",
        mode: "include",
        title: { ru: "Сопровождение на мероприятиях" },
      },
    ]);
    expect(result.some((service) => service.slug === "travel-by-arrangement")).toBe(false);
    expect(result.find((service) => service.slug === "social-companionship")?.title.ru).toBe(
      "Сопровождение на мероприятиях",
    );
    expect(DEFAULT_PROFILE_SERVICES[0].title.ru).toBe("Светское сопровождение");
  });

  it("allows a profile to opt into a globally disabled format", () => {
    const defaults = DEFAULT_PROFILE_SERVICES.map((service, index) => ({
      ...service,
      enabled: index === 0 ? false : service.enabled,
    }));

    const result = mergeProfileServices(defaults, [
      { slug: DEFAULT_PROFILE_SERVICES[0].slug, mode: "include" },
    ]);

    expect(result.some((service) => service.slug === DEFAULT_PROFILE_SERVICES[0].slug)).toBe(true);
  });

  it("uses slug, not localized copy or order, as the service identity", () => {
    const first = {
      ...DEFAULT_PROFILE_SERVICES[0],
      title: { ru: "Одинаково", en: "Same", ar: "نفسه" },
      sortOrder: 10,
    };
    const second = {
      ...DEFAULT_PROFILE_SERVICES[1],
      title: { ru: "Одинаково", en: "Same", ar: "نفسه" },
      sortOrder: 10,
    };
    const result = mergeProfileServices([second, first], []);

    expect(result.map((service) => service.slug)).toEqual([
      "business-events",
      "social-companionship",
    ]);
  });

  it("rejects duplicate slugs while allowing duplicate display labels", () => {
    const first = { ...DEFAULT_PROFILE_SERVICES[0] };
    const sameLabelDifferentSlug = {
      ...DEFAULT_PROFILE_SERVICES[1],
      title: { ...first.title },
      sortOrder: first.sortOrder,
    };
    expect(() => validateServiceCatalog([first, sameLabelDifferentSlug])).not.toThrow();
    expect(() => validateServiceCatalog([first, first])).toThrow(/Повторяется/);
  });
});

describe("service contract snapshots", () => {
  it("copies customer-facing terms without catalogue provenance", () => {
    const source: EffectiveProfileService = {
      slug: "social-companionship",
      title: { ru: "Сопровождение", en: "Companionship", ar: "مرافقة" },
      description: { ru: "Описание", en: "Description", ar: "الوصف" },
      includedWithTime: true,
      enabled: true,
      sortOrder: 10,
      source: "profile",
    };

    const snapshot = toServiceContractItem(source);
    expect(snapshot).toEqual({
      slug: source.slug,
      title: source.title,
      description: source.description,
      includedWithTime: true,
    });
    expect(snapshot).not.toHaveProperty("source");
    expect(snapshot).not.toHaveProperty("enabled");
    expect(snapshot).not.toHaveProperty("sortOrder");

    source.title.ru = "Будущий текст";
    expect(snapshot.title.ru).toBe("Сопровождение");
  });
});

describe("serviceSlugFromTitle", () => {
  it("makes a valid unique Latin id from any title", () => {
    expect(serviceSlugFromTitle("Ужин в ресторане", [])).toBe("uzhin-v-restorane");
    expect(serviceSlugFromTitle("Ужин в ресторане", ["uzhin-v-restorane"])).toBe(
      "uzhin-v-restorane-2",
    );
    for (const title of ["123", "Я", "!!!", "SPA & массаж", "x".repeat(200)]) {
      const slug = serviceSlugFromTitle(title, ["s-123-2"]);
      expect(slug).toMatch(/^[a-z][a-z0-9-]{1,63}$/);
    }
    expect(serviceSlugFromTitle("123", ["s-123"])).toBe("s-123-2");
  });
});
