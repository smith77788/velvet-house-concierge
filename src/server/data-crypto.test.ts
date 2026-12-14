import { afterEach, describe, expect, it, vi } from "vitest";
import {
  blindIndex,
  dataKeyReady,
  open,
  openRow,
  parseDataKey,
  resetDataKeyCache,
  seal,
  SEALED_PLACEHOLDER,
} from "./data-crypto";
import { contactIndex, sealedContact, searchIndexes } from "./lead-contact-seal";

const KEY = "k".repeat(40);
const NEW = "n".repeat(40);

afterEach(() => {
  vi.unstubAllEnvs();
  resetDataKeyCache();
});

describe("client data at rest", () => {
  it("changes nothing without DATA_KEY", () => {
    vi.stubEnv("DATA_KEY", "");
    expect(dataKeyReady()).toBe(false);
    expect(seal("+7 999 123-45-67")).toBe("+7 999 123-45-67");
    expect(blindIndex("phone:9991234567")).toBeNull();
    expect(sealedContact("phone", "+7 999 123-45-67")).toEqual({
      contact: "+7 999 123-45-67",
      contact_key: null,
    });
  });

  it("refuses a short key", () => {
    expect(parseDataKey("short")).toBeNull();
    vi.stubEnv("DATA_KEY", "short");
    expect(dataKeyReady()).toBe(false);
  });

  it("seals a contact so the database never holds it in the clear", () => {
    vi.stubEnv("DATA_KEY", KEY);
    const a = seal("@ivan_guest");
    const b = seal("@ivan_guest");
    expect(a).toMatch(/^enc1:/);
    expect(a).not.toContain("ivan");
    expect(a).not.toBe(b); // a fresh IV every time
    expect(open(a)).toBe("@ivan_guest");
    expect(seal("")).toBe("");
    expect(seal(a)).toBe(a);
    expect(open("plain")).toBe("plain");
  });

  it("finds the same phone however it was written", () => {
    vi.stubEnv("DATA_KEY", KEY);
    const a = contactIndex("phone", "+7 (999) 123-45-67");
    expect(a).toBeTruthy();
    expect(contactIndex("whatsapp", "89991234567")).toBe(a);
    expect(searchIndexes("8 999 123 45 67")).toContain(a);
    expect(contactIndex("phone", "позвоните вечером")).toBeNull();
  });

  it("opens sealed values in result rows and shows a placeholder without the key", () => {
    vi.stubEnv("DATA_KEY", KEY);
    const sealed = seal("guest@mail.ru");
    const row = openRow({ id: 1, contact: sealed, tags: [seal("x"), "y"], n: 5 });
    expect(row).toEqual({ id: 1, contact: "guest@mail.ru", tags: ["x", "y"], n: 5 });
    vi.stubEnv("DATA_KEY", "");
    resetDataKeyCache();
    expect(openRow({ contact: sealed }).contact).toBe(SEALED_PLACEHOLDER);
  });

  it("rotates keys: the new key encrypts, the old one still decrypts, the index stays", () => {
    vi.stubEnv("DATA_KEY", KEY);
    const old = seal("+79991234567");
    const index = contactIndex("phone", "+79991234567");
    vi.stubEnv("DATA_KEY", `2:${NEW},1:${KEY}`);
    resetDataKeyCache();
    expect(open(old)).toBe("+79991234567");
    const fresh = seal("+79991234567");
    expect(open(fresh)).toBe("+79991234567");
    expect(contactIndex("phone", "+79991234567")).toBe(index);
    vi.stubEnv("DATA_KEY", NEW);
    resetDataKeyCache();
    expect(open(old)).toBeNull();
  });
});
