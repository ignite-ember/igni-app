import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ChatItem } from "../chat/chatItem";
import { ScenarioPlayer, type ScenarioBeat } from "./subagentPlayer";

const item = (id: number): ChatItem => ({ kind: "assistant", id, text: `beat ${id}` });

/** A tape of three beats, 100ms, 300ms and 600ms from the start. */
const TAPE: ScenarioBeat[] = [
  { atMs: 100, kind: "item", item: item(1) },
  { atMs: 300, kind: "item", item: item(2) },
  { atMs: 600, kind: "item", item: item(3) },
];

/** The ids of the beats that landed, in order. */
function idsOf(beats: ScenarioBeat[]): number[] {
  return beats.map((beat) => (beat.kind === "item" ? beat.item.id : -1));
}

describe("the scenario player", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("lands the beats in order, on the clock", () => {
    const player = new ScenarioPlayer(TAPE);
    const seen: ScenarioBeat[] = [];
    player.onBeat((beat) => seen.push(beat));
    player.play();

    expect(seen).toEqual([]);
    vi.advanceTimersByTime(120);
    expect(idsOf(seen)).toEqual([1]);
    vi.advanceTimersByTime(200);
    expect(idsOf(seen)).toEqual([1, 2]);
    vi.advanceTimersByTime(320);
    expect(idsOf(seen)).toEqual([1, 2, 3]);
  });

  it("stops the beats when it is paused", () => {
    const player = new ScenarioPlayer(TAPE);
    const seen: ScenarioBeat[] = [];
    player.onBeat((beat) => seen.push(beat));
    player.play();
    vi.advanceTimersByTime(120);
    expect(idsOf(seen)).toEqual([1]);

    player.pause();
    vi.advanceTimersByTime(5000);

    expect(idsOf(seen)).toEqual([1]);
    expect(player.isRunning).toBe(false);
  });

  it("multiplies the step by the speed", () => {
    const slow = new ScenarioPlayer(TAPE);
    const slowSeen: ScenarioBeat[] = [];
    slow.onBeat((beat) => slowSeen.push(beat));
    slow.play();
    vi.advanceTimersByTime(120);
    expect(idsOf(slowSeen)).toEqual([1]);

    const fast = new ScenarioPlayer(TAPE);
    const fastSeen: ScenarioBeat[] = [];
    fast.onBeat((beat) => fastSeen.push(beat));
    fast.setSpeed(4);
    fast.play();
    vi.advanceTimersByTime(120);

    expect(idsOf(fastSeen)).toEqual([1, 2]);
    expect(fast.speedMultiplier).toBe(4);
  });

  it("does not advance while it is stopped", () => {
    const player = new ScenarioPlayer(TAPE);
    const seen: ScenarioBeat[] = [];
    player.onBeat((beat) => seen.push(beat));
    player.play();
    player.pause();

    player.tick(1000);

    expect(seen).toEqual([]);
  });

  it("runs one clock after a pause and a play", () => {
    const player = new ScenarioPlayer(TAPE);
    const seen: ScenarioBeat[] = [];
    player.onBeat((beat) => seen.push(beat));
    player.play();
    vi.advanceTimersByTime(120);
    expect(idsOf(seen)).toEqual([1]);

    player.pause();
    vi.advanceTimersByTime(400);
    player.play();
    vi.advanceTimersByTime(120);

    // One clock, not two: the second beat is still 180ms away.
    expect(idsOf(seen)).toEqual([1]);
  });

  it("replays the tape from the start when it is restarted", () => {
    const player = new ScenarioPlayer(TAPE);
    const seen: ScenarioBeat[] = [];
    player.onBeat((beat) => seen.push(beat));
    player.play();
    vi.advanceTimersByTime(1000);
    expect(idsOf(seen)).toEqual([1, 2, 3]);
    expect(player.isFinished).toBe(true);

    player.restart();

    expect(player.isFinished).toBe(false);
    expect(player.playedCount).toBe(0);
    seen.length = 0;
    vi.advanceTimersByTime(120);
    expect(idsOf(seen)).toEqual([1]);
  });

  it("stops the clock when the tape ends", () => {
    const player = new ScenarioPlayer(TAPE);
    player.play();
    vi.advanceTimersByTime(1000);

    expect(player.isFinished).toBe(true);
    expect(player.isRunning).toBe(false);
  });

  it("tells its listeners when the clock starts and stops", () => {
    const player = new ScenarioPlayer(TAPE);
    const states: boolean[] = [];
    player.onState((running) => states.push(running));

    player.play();
    expect(states).toEqual([true]);
    player.pause();
    expect(states).toEqual([true, false]);
  });

  it("stops telling a listener that unsubscribed", () => {
    const player = new ScenarioPlayer(TAPE);
    const seen: ScenarioBeat[] = [];
    const off = player.onBeat((beat) => seen.push(beat));
    off();
    player.play();
    vi.advanceTimersByTime(1000);

    expect(seen).toEqual([]);
  });
});
