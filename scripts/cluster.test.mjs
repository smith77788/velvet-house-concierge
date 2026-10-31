import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseConcurrency, restartDelayMs } from "./cluster.mjs";

describe("cluster launcher", () => {
  it("keeps one process unless asked for more", () => {
    assert.equal(parseConcurrency(undefined, 8), 1);
    assert.equal(parseConcurrency("", 8), 1);
    assert.equal(parseConcurrency("0", 8), 1);
    assert.equal(parseConcurrency("-3", 8), 1);
    assert.equal(parseConcurrency("abc", 8), 1);
    assert.equal(parseConcurrency("1.5", 8), 1);
  });

  it("takes an explicit count, with a sane ceiling", () => {
    assert.equal(parseConcurrency("2", 8), 2);
    assert.equal(parseConcurrency(" 4 ", 8), 4);
    assert.equal(parseConcurrency("500", 8), 32);
  });

  it("auto: one per core, at most eight", () => {
    assert.equal(parseConcurrency("auto", 1), 1);
    assert.equal(parseConcurrency("AUTO", 4), 4);
    assert.equal(parseConcurrency("auto", 48), 8);
  });

  it("waits longer before restarting a process that keeps dying", () => {
    assert.equal(restartDelayMs(1), 1000);
    assert.equal(restartDelayMs(2), 2000);
    assert.equal(restartDelayMs(4), 8000);
    assert.equal(restartDelayMs(20), 30000);
  });
});
