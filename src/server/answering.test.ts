import { describe, expect, it } from "vitest";
import {
  answeringAll,
  answeringNow,
  ANSWERING_TTL_MS,
  captureAnsweringClear,
  clearAnswering,
  markAnswering,
} from "./answering";

describe("who is answering a client", () => {
  it("shows the mark to other managers, not to its owner", () => {
    markAnswering("c1", 1, "@anna", 0);
    expect(answeringNow("c1", 2, 10)).toEqual({ managerId: 1, name: "@anna" });
    expect(answeringNow("c1", 1, 10)).toBeNull();
    expect(answeringAll(10)).toMatchObject({ c1: { name: "@anna" } });
  });

  it("expires and clears", () => {
    markAnswering("c2", 1, "@anna", 0);
    expect(answeringNow("c2", 2, ANSWERING_TTL_MS + 1)).toBeNull();
    markAnswering("c3", 1, "@anna", 0);
    clearAnswering("c3", 2);
    expect(answeringNow("c3", 2, 1)).not.toBeNull();
    clearAnswering("c3", 1);
    expect(answeringNow("c3", 2, 1)).toBeNull();
  });

  it("cannot clear a later mark when the sender was not composing", () => {
    const clear = captureAnsweringClear("c4", 1);
    markAnswering("c4", 1, "@anna", 0);
    clear();
    expect(answeringNow("c4", 2, 1)).toEqual({ managerId: 1, name: "@anna" });
  });

  it("cannot clear another manager's mark or a same-name refresh", () => {
    markAnswering("c5", 1, "@anna", 0);
    captureAnsweringClear("c5", 2)();
    expect(answeringNow("c5", 2, 1)).not.toBeNull();
    const clear = captureAnsweringClear("c5", 1);
    markAnswering("c5", 1, "@anna", 0);
    clear();
    expect(answeringNow("c5", 2, 1)).not.toBeNull();
  });
});
