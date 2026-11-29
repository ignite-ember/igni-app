/**
 * The clock a scripted run plays on.
 *
 * The demo needs the events to arrive over time the way the backend's
 * ``orchestrate_event`` push delivers them, so the team card fills in
 * as it does live rather than appearing whole. The player owns the
 * tape and the timer; the view draws what has landed and wires the
 * controls.
 */

import type { ChatItem } from "../chat/chatItem";
import type { OrchestrateEvent } from "../protocol/orchestrateEvents";

/** What one beat of a tape does to the transcript. */
export type ScenarioBeat = {
  /** Milliseconds from the start of the tape. */
  atMs: number;
  /** The beat, in one line: what the person should be looking at. */
  note?: string;
} & (
  /** An event of the team run; folded by the chat's own reducer. */
  | { kind: "orchestrate"; event: OrchestrateEvent }
  /** A new chat item: the question, the answer, the spawn call. */
  | { kind: "item"; item: ChatItem }
  /** The tool call that is running finishes. */
  | { kind: "tool_done"; result: string; isError: boolean }
);

/** What any tape's beat has: when it lands. A workflow's tape plays
 *  on the same clock with beats of its own. */
export interface TimedBeat {
  /** Milliseconds from the start of the tape. */
  atMs: number;
}

/** A beat and the millisecond it lands at, from the start of the tape. */
interface ScheduledBeat<B extends TimedBeat> {
  at: number;
  beat: B;
}

/** The speeds the demo offers, as multiples of real time. */
export const SCENARIO_SPEEDS = [1, 4, 16] as const;

/** How often the clock ticks, in wall milliseconds. */
const TICK_MS = 40;

/** Plays a scripted run on a timer: it can be paused, sped up and
 *  started over. */
export class ScenarioPlayer<B extends TimedBeat = ScenarioBeat> {
  private readonly schedule: readonly ScheduledBeat<B>[];
  private readonly beatListeners = new Set<(beat: B) => void>();
  private readonly stateListeners = new Set<(running: boolean) => void>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private elapsedMs = 0;
  private cursor = 0;
  private speed = 1;

  constructor(tape: readonly B[]) {
    this.schedule = tape.map((beat) => ({ at: beat.atMs, beat }));
  }

  /** Start the clock. */
  play(): void {
    if (this.timer !== null) return;
    this.timer = setInterval(() => this.tick(TICK_MS), TICK_MS);
    this.stateListeners.forEach((listener) => listener(true));
  }

  /** Stop the clock; the tape keeps its place. */
  pause(): void {
    if (this.timer === null) return;
    clearInterval(this.timer);
    this.timer = null;
    this.stateListeners.forEach((listener) => listener(false));
  }

  /** Start the tape over from its first beat. */
  restart(): void {
    this.pause();
    this.elapsedMs = 0;
    this.cursor = 0;
    this.play();
  }

  /** The speed the tape plays at; ``1`` is real time. */
  setSpeed(multiplier: number): void {
    this.speed = multiplier > 0 ? multiplier : 1;
  }

  get speedMultiplier(): number {
    return this.speed;
  }

  get isRunning(): boolean {
    return this.timer !== null;
  }

  /** Every beat has landed. */
  get isFinished(): boolean {
    return this.cursor >= this.schedule.length;
  }

  /** The beats that have landed so far. */
  get playedCount(): number {
    return this.cursor;
  }

  /** Listen for the beats as they land; the result unsubscribes. */
  onBeat(listener: (beat: B) => void): () => void {
    this.beatListeners.add(listener);
    return () => {
      this.beatListeners.delete(listener);
    };
  }

  /** Listen for the clock starting and stopping; the result unsubscribes. */
  onState(listener: (running: boolean) => void): () => void {
    this.stateListeners.add(listener);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  /** The clock's tick: move the playhead by ``wallMs`` of wall time,
   *  scaled by the speed, and emit what landed. */
  tick(wallMs: number): void {
    if (this.timer === null) return;
    this.elapsedMs += wallMs * this.speed;
    while (this.cursor < this.schedule.length && this.schedule[this.cursor].at <= this.elapsedMs) {
      const beat = this.schedule[this.cursor].beat;
      this.cursor += 1;
      this.beatListeners.forEach((listener) => listener(beat));
    }
    if (this.isFinished) this.pause();
  }
}
