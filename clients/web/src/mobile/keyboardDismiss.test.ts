// @vitest-environment jsdom
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { putKeyboardAway, tapKeepsKeyboard, typingInto, useKeyboardDismiss } from "./keyboardDismiss";

function touch(type: string, target: Element, x: number, y: number, timeStamp = 0): void {
  const e = new Event(type, { bubbles: true, cancelable: true }) as TouchEvent;
  const point = { clientX: x, clientY: y, target };
  Object.defineProperty(e, "touches", { value: type === "touchend" ? [] : [point] });
  Object.defineProperty(e, "changedTouches", { value: [point] });
  Object.defineProperty(e, "timeStamp", { value: timeStamp });
  target.dispatchEvent(e);
}

function tap(target: Element, held = 100): void {
  touch("touchstart", target, 50, 50, 0);
  touch("touchend", target, 50, 50, held);
}

function drag(target: Element, dx: number, dy: number): void {
  touch("touchstart", target, 50, 50, 0);
  touch("touchmove", target, 50 + dx, 50 + dy, 50);
  touch("touchend", target, 50 + dx, 50 + dy, 100);
}

let field: HTMLTextAreaElement;
let message: HTMLElement;
let send: HTMLButtonElement;
let composerGap: HTMLElement;

beforeEach(() => {
  document.body.innerHTML = `
    <main>
      <div class="chat-list"><p class="message">An answer</p></div>
      <div class="composer"><div class="composer-bar"><textarea></textarea><button type="button">Send</button></div></div>
    </main>`;
  field = document.querySelector("textarea")!;
  message = document.querySelector(".message")!;
  send = document.querySelector("button")!;
  composerGap = document.querySelector(".composer-bar")!;
  field.focus();
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

describe("what the keyboard is up for", () => {
  it("is a text field, not a control drawn as an input", () => {
    expect(typingInto(field)).toBe(true);
    const box = document.createElement("input");
    box.type = "checkbox";
    expect(typingInto(box)).toBe(false);
    expect(typingInto(send)).toBe(false);
  });

  it("goes away only when a field has the focus", () => {
    expect(putKeyboardAway()).toBe(true);
    expect(document.activeElement).not.toBe(field);
    expect(putKeyboardAway()).toBe(false);
  });

  it("stays for a tap on a control or anywhere in the composer", () => {
    expect(tapKeepsKeyboard(send)).toBe(true);
    expect(tapKeepsKeyboard(composerGap)).toBe(true);
    expect(tapKeepsKeyboard(message)).toBe(false);
  });
});

describe("igni mobile with the keyboard up", () => {
  it("puts it away for a tap on a message", () => {
    renderHook(() => useKeyboardDismiss(true));
    tap(message);
    expect(document.activeElement).not.toBe(field);
  });

  it("keeps it for a tap on Send, and in the composer", () => {
    renderHook(() => useKeyboardDismiss(true));
    tap(send);
    tap(composerGap);
    expect(document.activeElement).toBe(field);
  });

  it("keeps it for a press held to select text", () => {
    renderHook(() => useKeyboardDismiss(true));
    tap(message, 800);
    expect(document.activeElement).toBe(field);
  });

  it("puts it away for a drag down the conversation, and keeps it for a drag up", () => {
    renderHook(() => useKeyboardDismiss(true));
    drag(message, 0, -60);
    expect(document.activeElement).toBe(field);
    drag(message, 0, 60);
    expect(document.activeElement).not.toBe(field);
  });

  it("keeps it for a drag inside the field, where a long draft scrolls", () => {
    renderHook(() => useKeyboardDismiss(true));
    drag(field, 0, 60);
    expect(document.activeElement).toBe(field);
  });

  it("does nothing where it is off", () => {
    renderHook(() => useKeyboardDismiss(false));
    tap(message);
    drag(message, 0, 60);
    expect(document.activeElement).toBe(field);
  });
});
