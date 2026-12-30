// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { watchStepStrips } from "./stepStrip";

function group(): { head: HTMLButtonElement; strip: HTMLElement; marker: HTMLButtonElement } {
  document.body.innerHTML = `
    <div class="activity-group">
      <button class="activity-head" aria-expanded="false">bash</button>
      <div class="activity-markers" role="toolbar">
        <span class="step-marker-slot"><button class="step-marker-btn">read_file</button></span>
      </div>
    </div>`;
  return {
    head: document.querySelector<HTMLButtonElement>(".activity-head")!,
    strip: document.querySelector<HTMLElement>(".activity-markers")!,
    marker: document.querySelector<HTMLButtonElement>(".step-marker-btn")!,
  };
}

describe("watchStepStrips", () => {
  let stop: (() => void) | null = null;
  afterEach(() => {
    stop?.();
    stop = null;
    document.body.innerHTML = "";
  });

  it("opens the steps when the strip is tapped, as its row does", () => {
    const { head, strip } = group();
    const opened = vi.fn();
    head.addEventListener("click", opened);
    stop = watchStepStrips(document);
    strip.click();
    expect(opened).toHaveBeenCalledTimes(1);
  });

  it("leaves a marker's own click to the marker, for VoiceOver and a keyboard", () => {
    const { head, marker } = group();
    const opened = vi.fn();
    head.addEventListener("click", opened);
    stop = watchStepStrips(document);
    marker.click();
    expect(opened).not.toHaveBeenCalled();
  });

  it("does nothing once stopped", () => {
    const { head, strip } = group();
    const opened = vi.fn();
    head.addEventListener("click", opened);
    watchStepStrips(document)();
    strip.click();
    expect(opened).not.toHaveBeenCalled();
  });
});
