import { afterEach, describe, expect, it } from "vitest";
import { generateBackground, imageGenAvailable } from "./image-gen";

const KEY = "IMAGE_GEN_API_KEY";

afterEach(() => {
  delete process.env[KEY];
});

describe("image generation gate", () => {
  it("is off and returns null without a key", async () => {
    delete process.env[KEY];
    expect(imageGenAvailable()).toBe(false);
    expect(await generateBackground("anything")).toBeNull();
  });

  it("reports available once a key is set", () => {
    process.env[KEY] = "sk-test";
    expect(imageGenAvailable()).toBe(true);
  });
});
