import { describe, expect, it } from "vitest";
import { describeMessage } from "./relay";

describe("describeMessage", () => {
  it("keeps text, caption and media kind for the archive", () => {
    expect(describeMessage({ text: "Привет" })).toEqual({
      text: "Привет",
      media: null,
      fileId: null,
    });
    expect(
      describeMessage({ caption: "фото", photo: [{ file_id: "s" }, { file_id: "big" }] }),
    ).toEqual({
      text: "фото",
      media: "фото",
      fileId: "big",
    });
    expect(describeMessage({ voice: { file_id: "v" } }).media).toBe("голосовое");
  });
});
