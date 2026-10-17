import { describe, expect, test } from "vitest";
import { parseProfileCaption, resolveCities } from "@/bot/parser";
import { normalizeProfile } from "@/lib/profile-format";

const parse = (s: string) => normalizeProfile(parseProfileCaption(s));

describe("parseProfileCaption", () => {
  test("field template", () => {
    const { profile, errors } = parse(
      [
        "Имя: алиса",
        "Возраст: 24",
        "Город: Москва",
        "Рост: 175",
        "Языки: английский, Русский",
        "Интересы: искусство, гастрономия",
        "Статус: свободна",
        "Поездки: да",
        "Описание: Люблю театр.",
        "И долгие прогулки.",
      ].join("\n"),
    );
    expect(errors).toEqual([]);
    expect(profile.name).toBe("Алиса");
    expect(profile.age).toBe(24);
    expect(profile.citySlug).toBe("moscow");
    expect(profile.heightCm).toBe(175);
    expect(profile.languages).toEqual(["Русский", "Английский"]);
    expect(profile.interests).toEqual(["Искусство", "Гастрономия"]);
    expect(profile.bio).toBe("Люблю театр. И долгие прогулки.");
    expect(profile.travelAvailable).toBe(true);
  });

  test.each(["Пхукет", "на Пхукете", "Phuket", "HKT", "بوكيت"])(
    "recognizes Phuket city alias: %s",
    (city) => {
      const { profile, errors } = parse(`Имя: Анна\nВозраст: 24\nГород: ${city}`);
      expect(errors).toEqual([]);
      expect(profile.citySlug).toBe("phuket");
    },
  );

  test("free-form channel post with emoji, contacts and prices", () => {
    const { profile, errors } = parse(
      [
        "🔥 Алина, 23 года",
        "📍 Мск, центр",
        "Рост 168, вес 50, грудь 2",
        "Говорю на английском и французском",
        "",
        "Обожаю живую музыку и хорошие рестораны 🍷. Легко поддержу беседу.",
        "",
        "💰 1 час — 20 000₽",
        "Связь: @velvet_manager",
        "#москва #новинка",
      ].join("\n"),
    );
    expect(errors).toEqual([]);
    expect(profile.name).toBe("Алина");
    expect(profile.age).toBe(23);
    expect(profile.citySlug).toBe("moscow");
    expect(profile.heightCm).toBe(168);
    expect(profile.weightKg).toBe(50);
    expect(profile.bust).toBe("2");
    expect(profile.languages).toEqual(["Английский", "Французский"]);
    expect(profile.bio).toBe("Обожаю живую музыку и хорошие рестораны. Легко поддержу беседу.");
    expect(profile.bio).not.toMatch(/@|₽|вес/);
    expect(profile.shortIntro).toBe("Обожаю живую музыку и хорошие рестораны.");
  });

  test("retains multilingual body fields and unknown labelled facts", () => {
    const { profile } = parse(
      [
        "Name: Alina",
        "Age: 24",
        "City: Dubai",
        "Height: 172 cm",
        "Poids: 54 kg",
        "Poitrine: 3",
        "Measurements: 90×60×92",
        "Hair color: brunette",
      ].join("\n"),
    );
    expect(profile).toMatchObject({
      heightCm: 172,
      weightKg: 54,
      bust: "3",
      measurements: "90×60×92",
    });
    expect(profile.details).toContainEqual({ label: "Hair color", value: "brunette" });
  });

  test("never exposes a price disguised as an unknown labelled fact", () => {
    const { profile } = parse("Alina, 24\nDubai\nRate: 1000 AED\nHair: brunette");
    expect(profile.details).toEqual([{ label: "Hair", value: "brunette" }]);
  });

  test.each([
    ["Кристина\n170/60\n3-3.5\n19 лет\nМосква", 170, 60, "3-3.5", ""],
    ["Катерина, 22 года\nМосква\nРост 160\nВес 48\nГрудь 2\n84/62/90", 160, 48, "2", "84/62/90"],
    ["Ксения\n18 лет\nМосква\nНатуральная грудь 3\nРост 170\nВес 55", 170, 55, "3", ""],
  ])(
    "parses compact real-world questionnaire: %s",
    (caption, height, weight, bust, measurements) => {
      const { profile } = parse(caption);
      expect(profile).toMatchObject({ heightCm: height, weightKg: weight, bust, measurements });
    },
  );

  test("city from hashtag, name alone on first line", () => {
    const { profile } = parse("Виктория\n26 лет, 170 см\nЭлегантная и спокойная.\n#дубай");
    expect(profile.name).toBe("Виктория");
    expect(profile.age).toBe(26);
    expect(profile.heightCm).toBe(170);
    expect(profile.citySlug).toBe("dubai");
    expect(profile.bio).toBe("Элегантная и спокойная.");
  });

  test("Питер and no travel", () => {
    const { profile } = parse("София 22\nПитер\nБез выездов\nСтудентка, люблю балет");
    expect(profile.citySlug).toBe("saint-petersburg");
    expect(profile.travelAvailable).toBe(false);
    expect(profile.bio).toBe("Студентка, люблю балет");
  });

  test("recognizes the inflected full Saint Petersburg name", () => {
    expect(parse("Алина, 24\nВ Санкт-Петербурге").profile.citySlug).toBe("saint-petersburg");
  });

  test.each(["Москву", "из Москвы"])("recognizes inflected Moscow names: %s", (city) => {
    expect(resolveCities(city)).toEqual(["moscow"]);
    expect(parse(`Алина, 24\n${city}`).profile.citySlug).toBe("moscow");
  });

  test("under 18 and unknown city are blocking errors", () => {
    const { errors } = parse("Имя: Катя\nВозраст: 17\nГород: Тверь");
    expect(errors.some((e) => e.includes("младше 18"))).toBe(true);
    expect(errors.some((e) => e.includes("город"))).toBe(true);
  });

  test("defaults: language and generated intro", () => {
    const { profile, warnings } = parse("Ева, 25\nКазань");
    expect(profile.languages).toEqual(["Русский"]);
    expect(warnings.length).toBeGreaterThan(0);
    expect(profile.shortIntro).toBe("Сопровождение в Казани.");
  });

  test.each([
    ["Возраст — 24 y\nГород - Dubai", 24, "dubai"],
    ["Age | 25 years old\nLocation: Saint Petersburg", 25, "saint-petersburg"],
    ["Алина 26 yo\n📍 DXB", 26, "dubai"],
    ["Имя = Sofia\nВозраст: 23 г.\nГде: Санкт-Петербург", 23, "saint-petersburg"],
    ["الاسم: Alina\nالعمر: ٢٤ سنة\nالمدينة: دبي", 24, "dubai"],
  ])("normalizes alternate age/city notation: %s", (caption, age, city) => {
    const { profile, errors } = parse(caption);
    expect(errors.filter((error) => error.includes("возраст"))).toEqual([]);
    expect(profile.age).toBe(age);
    expect(profile.citySlug).toBe(city);
  });

  test("normalizes compact languages and measurements", () => {
    const { profile, errors } = parse(
      [
        "Name: Alina",
        "Age: 24 yo",
        "City: Abu Dhabi",
        "Height — 1.75 m",
        "Languages | RU + EN + FR",
      ].join("\n"),
    );
    expect(errors).toEqual([]);
    expect(profile.citySlug).toBe("abu-dhabi");
    expect(profile.heightCm).toBe(175);
    expect(profile.languages).toEqual(["Русский", "Английский", "Французский"]);
  });

  test("keeps languages when they share a line with height", () => {
    const { profile } = parse("Алина, 24 yo\nРост 175 · English + French\nМосква");
    expect(profile.heightCm).toBe(175);
    expect(profile.languages).toEqual(["Английский", "Французский"]);
    expect(profile.citySlug).toBe("moscow");
  });

  test("recognizes common city and language codes from channel posts", () => {
    const { profile, errors } = parse(
      "Alina, 24 yo · MOW\n175 cm · RUS + ENG + ARA\nAvailable for travel",
    );
    expect(errors).toEqual([]);
    expect(profile.citySlug).toBe("moscow");
    expect(profile.heightCm).toBe(175);
    expect(profile.languages).toEqual(["Русский", "Английский", "Арабский"]);
    expect(profile.travelAvailable).toBe(true);
  });

  test.each([
    ["Алина\n24\nМосква\n175", 24, 175],
    ["Alina\n25\nDubai\n1.75 m", 25, 175],
    ["София\n26\nКазань\n1,75", 26, 175],
  ])("recognizes standalone age and height rows: %s", (caption, age, height) => {
    const { profile } = parse(caption);
    expect(profile.age).toBe(age);
    expect(profile.heightCm).toBe(height);
  });

  test("recognizes a bare height before a language list", () => {
    const { profile } = parse("Алина, 24\nМосква\n175 · English + French");
    expect(profile.heightCm).toBe(175);
    expect(profile.languages).toEqual(["Английский", "Французский"]);
  });

  test("recognizes a single language row", () => {
    expect(parse("Алина, 24\nМосква\nEnglish").profile.languages).toEqual(["Английский"]);
  });

  test.each(["Английский язык", "English language"])(
    "recognizes a language followed by its marker: %s",
    (line) => {
      expect(parse(`Алина, 24\nМосква\n${line}`).profile.languages).toEqual(["Английский"]);
    },
  );

  test("recognizes a spoken-language row", () => {
    expect(parse("Алина, 24\nМосква\nSpoken English").profile.languages).toEqual(["Английский"]);
  });

  test.each(["٢٤", "۲۴"])("normalizes Arabic-script digits: %s", (age) => {
    const { profile, errors } = parse(`Alina, ${age}\nدبي\n١٧٥ سم\nEnglish`);
    expect(errors).toEqual([]);
    expect(profile.age).toBe(24);
    expect(profile.citySlug).toBe("dubai");
    expect(profile.heightCm).toBe(175);
  });

  test("parses Arabic field labels", () => {
    const { profile, errors } = parse(
      ["الاسم: Alina", "العمر: ٢٤", "المدينة: دبي", "الطول: ١٧٥ سم", "اللغات: English"].join("\n"),
    );
    expect(errors).toEqual([]);
    expect(profile.name).toBe("Alina");
    expect(profile.age).toBe(24);
    expect(profile.citySlug).toBe("dubai");
    expect(profile.heightCm).toBe(175);
    expect(profile.languages).toEqual(["Английский"]);
  });

  test("parses Arabic free-form language markers and names", () => {
    const { profile, errors } = parse("Alina, 24\nدبي\nأتحدث الإنجليزية والفرنسية");
    expect(errors).toEqual([]);
    expect(profile.citySlug).toBe("dubai");
    expect(profile.languages).toEqual(["Английский", "Французский"]);
  });

  test("recognizes a standalone Arabic language row", () => {
    expect(parse("Alina, 24\nدبي\nالإنجليزية").profile.languages).toEqual(["Английский"]);
  });

  test("normalizes Arabic negative travel and availability values", () => {
    const { profile, errors } = parse(
      ["الاسم: Alina", "العمر: ٢٤", "المدينة: دبي", "السفر: لا", "الحالة: غير متاحة"].join("\n"),
    );
    expect(errors).toEqual([]);
    expect(profile.travelAvailable).toBe(false);
    expect(profile.availability).toBe("unavailable");
  });

  test("recognizes Arabic height without the definite article", () => {
    const { profile, errors } = parse("الاسم: Alina\nالعمر: ٢٤\nالمدينة: دبي\nطول: ١٧٥ سم");
    expect(errors).toEqual([]);
    expect(profile.heightCm).toBe(175);
  });

  test("does not leak Arabic body and contact fields into the bio", () => {
    const parsed = parseProfileCaption(
      [
        "الاسم: Alina",
        "العمر: ٢٤",
        "المدينة: دبي",
        "الوزن: ٥٠",
        "المقاسات: 90-60-90",
        "التواصل: @manager",
        "أحب الموسيقى.",
      ].join("\n"),
    );
    expect(parsed.bio).toBe("أحب الموسيقى.");
    expect(parsed.bio).not.toContain("الوزن");
    expect(parsed.bio).not.toContain("المقاسات");
    expect(parsed.bio).not.toContain("التواصل");
  });

  test.each([
    ["175 см / 90-60-90", 175],
    ["1,75 м · 90×60×90", 175],
  ])("keeps bare height next to body parameters: %s", (line, height) => {
    expect(parse(`Алина, 24\nМосква\n${line}`).profile.heightCm).toBe(height);
  });

  test("parses several labelled fields from one markdown-formatted line", () => {
    const { profile, errors } = parse(
      "**Name:** Alina | **Age:** 24 y.o. | **City:** Dubai | **Height:** 1.72 m",
    );
    expect(errors).toEqual([]);
    expect(profile.name).toBe("Alina");
    expect(profile.age).toBe(24);
    expect(profile.citySlug).toBe("dubai");
    expect(profile.heightCm).toBe(172);
  });

  test("splits comma-separated labelled fields without breaking list values", () => {
    const { profile, errors } = parse(
      "Имя: Alina, Возраст 25 года, Город: Москва, Рост: 175 см, Языки: English | Arabic",
    );
    expect(errors).toEqual([]);
    expect(profile.age).toBe(25);
    expect(profile.citySlug).toBe("moscow");
    expect(profile.heightCm).toBe(175);
    expect(profile.languages).toEqual(["Английский", "Арабский"]);
  });

  test.each([
    ["SPB", "saint-petersburg"],
    ["LED", "saint-petersburg"],
    ["DXB", "dubai"],
    ["AUH", "abu-dhabi"],
    ["أبو ظبي", "abu-dhabi"],
  ])("recognizes the city code %s", (code, city) => {
    expect(parse(`Возраст: 25\nГород: ${code}`).profile.citySlug).toBe(city);
  });

  test.each([
    ["Города: Dubai, Abu Dhabi", ["dubai", "abu-dhabi"]],
    ["📍 Dubai / Abu Dhabi", ["dubai", "abu-dhabi"]],
    ["Cities: Dubai and Abu Dhabi", ["dubai", "abu-dhabi"]],
  ])("keeps primary and secondary cities from one questionnaire: %s", (location, cities) => {
    const { profile, errors } = parse(`Имя: Alina\nВозраст: 24\n${location}`);
    expect(errors).toEqual([]);
    expect(profile.citySlug).toBe(cities[0]);
    expect(profile.citySlugs).toEqual(cities);
  });

  test("does not treat a city mentioned in a long bio as a location", () => {
    const { profile } = parse(
      "Имя: Alina\nВозраст: 24\nГород: Dubai\nМне нравится Дубай, но я не живу там постоянно.",
    );
    expect(profile.citySlugs).toEqual(["dubai"]);
    expect(profile.bio).toContain("Дубай");
  });
});

describe("free-form edge cases", () => {
  test.each(["📍 Тверь", "Г. Тверь", "Г Тверь"])(
    "keeps an unknown city from a location marker: %s",
    (location) => {
      const parsed = parseProfileCaption(`🔥 Алина, 23\n${location}\nОбожаю музыку. Связь @m`);
      expect(parsed.cityRaw).toBe("Тверь");
      expect(parsed.citySlug).toBe("");
      expect(parsed.bio).toBe("Обожаю музыку.");
    },
  );
});

describe("documented template (all fields)", () => {
  test("parses every field", () => {
    const data = parseProfileCaption(
      [
        "Имя: Алиса",
        "Возраст: 24",
        "Город: Москва",
        "Рост: 175",
        "Языки: русский, английский",
        "Интересы: Искусство; Гастрономия",
        "Статус: ограничено",
        "Поездки: нет",
        "Featured: да",
        "Описание: первая строка",
        "вторая строка",
      ].join("\n"),
    );
    expect(data).toMatchObject({
      name: "Алиса",
      age: 24,
      citySlug: "moscow",
      heightCm: 175,
      interests: ["Искусство", "Гастрономия"],
      availability: "limited",
      travelAvailable: false,
      featured: true,
      bio: "первая строка\nвторая строка",
    });
    expect(data.languages).toEqual(["Русский", "Английский"]);
  });
});

describe("parser edge cases", () => {
  test("empty or blank captions give an empty profile", () => {
    for (const c of ["", "  \n\n "]) {
      expect(parseProfileCaption(c)).toMatchObject({ name: "", age: 0, citySlug: "", bio: "" });
    }
  });

  test("Windows line endings and a trailing contact line", () => {
    const p = parseProfileCaption(
      "Имя: Алиса\r\nВозраст: 24\r\nГород: Москва\r\nОписание: Люблю театр.\r\nВторая строка.\r\nСвязь: @manager_x",
    );
    expect(p).toMatchObject({ name: "Алиса", age: 24, citySlug: "moscow" });
    expect(p.bio).toBe("Люблю театр.\nВторая строка.");
  });

  test("a contact word inside a field value does not swallow the field", () => {
    const p = parseProfileCaption("Имя: Алиса\nОписание: Чудесная девушка, пишите @manager_x");
    expect(p.bio).toBe("Чудесная девушка");
    const q = parseProfileCaption("Город: Москва. Связь: @manager_x");
    expect(q.citySlug).toBe("moscow");
  });

  test("never leaks phones, links, handles or prices into the profile", () => {
    const p = parseProfileCaption(
      "🔥 Алиса, 24 года\n📍 Москва\nРост 170, вес 50, грудь 3\n+7 (999) 123-45-67\nhttps://t.me/agency\nЧас 500$ ночь 2000$\nНежная и элегантная.\nwhatsapp +971501234567",
    );
    expect(p).toMatchObject({ name: "Алиса", age: 24, citySlug: "moscow", heightCm: 170 });
    const all = JSON.stringify(p);
    for (const leak of ["999", "t.me", "agency", "500", "971", "вес", "грудь"])
      expect(all).not.toContain(leak);
    expect(p.bio).toBe("Нежная и элегантная.");
  });

  test("recognises the city in the locative case", () => {
    expect(parseProfileCaption("Анна\nЖиву в Санкт-Петербурге").citySlug).toBe("saint-petersburg");
    expect(parseProfileCaption("Анна\nСейчас в Питере").citySlug).toBe("saint-petersburg");
  });

  test("template fields: no travel, busy", () => {
    expect(parseProfileCaption("Имя: Алиса\nВыезд: нет\nСтатус: занята")).toMatchObject({
      travelAvailable: false,
      availability: "unavailable",
    });
  });

  test("implausible numbers are rejected by normalizeProfile", () => {
    const r = parse("Имя: Алиса\nВозраст: 17\nРост: 1700\nГород: Москва");
    expect(r.errors.join(" ")).toContain("младше");
    expect(r.profile.heightCm).toBeNull();
  });

  test.each(["24 лет", "24 года", "24 г", "24 y", "24 yo", "24 y.o.", "24 years old", "٢٤ سنة"])(
    "normalizes age marker %s",
    (value) => {
      const { profile, errors } = parse(`Имя: Алиса\nВозраст: ${value}\nГород: Dubai`);
      expect(profile.age).toBe(24);
      expect(errors.filter((error) => error.includes("возраст"))).toEqual([]);
    },
  );

  test("normalizes city slugs, markers and locative forms", () => {
    expect(parseProfileCaption("Имя: Алиса\nГород: city: dubai").citySlug).toBe("dubai");
    expect(parseProfileCaption("Имя: Алиса\nГород: в Дубае").citySlug).toBe("dubai");
    expect(parseProfileCaption("Имя: Алиса\nГород: abu-dhabi").citySlug).toBe("abu-dhabi");
  });

  test("normalizes multilingual language separators and removes duplicates", () => {
    const { profile } = parse(
      "Имя: Алиса\nВозраст: 24 y/o\nГород: Dubai\nЯзыки: RU، English و Arabic + English",
    );
    expect(profile.languages).toEqual(["Русский", "Английский", "Арабский"]);
  });
});
