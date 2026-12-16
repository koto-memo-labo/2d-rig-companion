'use strict';

/**
 * Pure state-machine tracker for macOS CoreGraphics global input activity.
 *
 * Primarily observes monotonic per-event counters (CGEventSourceCounterForEventType)
 * for keyDown / leftMouseDown / rightMouseDown — immune to macOS's 0.5s timestamp
 * quantization on CGEventSourceSecondsSinceLastEventType. Falls back to elapsed-seconds
 * detection when counters are unavailable.
 *
 * Never inspects key codes, characters, or input contents.
 */
class GlobalInputActivityTracker {
  constructor() {
    this.lastPollMs = null;
    this.prevKeyCount = null;
    this.prevLeftClickCount = null;
    this.prevRightClickCount = null;
    this.prevKeySec = null;
    this.prevLeftClickSec = null;
    this.prevRightClickSec = null;
  }

  reset() {
    this.lastPollMs = null;
    this.prevKeyCount = null;
    this.prevLeftClickCount = null;
    this.prevRightClickCount = null;
    this.prevKeySec = null;
    this.prevLeftClickSec = null;
    this.prevRightClickSec = null;
  }

  /**
   * @param {number} nowMs Monotonic timestamp in milliseconds
   * @param {{
   *   keyDownCount?: number | null,
   *   leftMouseDownCount?: number | null,
   *   rightMouseDownCount?: number | null,
   *   keyDown?: number | null,
   *   leftMouseDown?: number | null,
   *   rightMouseDown?: number | null,
   * }} samples
   * @returns {{ key: boolean, click: boolean }}
   */
  poll(nowMs, samples) {
    const keyCount = sanitizeCount(samples && samples.keyDownCount);
    const leftCount = sanitizeCount(samples && samples.leftMouseDownCount);
    const rightCount = sanitizeCount(samples && samples.rightMouseDownCount);

    const keySec = sanitizeSeconds(samples && samples.keyDown);
    const leftSec = sanitizeSeconds(samples && samples.leftMouseDown);
    const rightSec = sanitizeSeconds(samples && samples.rightMouseDown);

    if (this.lastPollMs === null) {
      this.lastPollMs = nowMs;
      this.prevKeyCount = keyCount;
      this.prevLeftClickCount = leftCount;
      this.prevRightClickCount = rightCount;
      this.prevKeySec = keySec;
      this.prevLeftClickSec = leftSec;
      this.prevRightClickSec = rightSec;
      return { key: false, click: false };
    }

    const dtSec = Math.max(0, (nowMs - this.lastPollMs) / 1000);
    const keyTriggered =
      keyCount !== null && this.prevKeyCount !== null
        ? detectCounterIncrease(this.prevKeyCount, keyCount)
        : detectNewEvent(this.prevKeySec, keySec, dtSec);
    const leftTriggered =
      leftCount !== null && this.prevLeftClickCount !== null
        ? detectCounterIncrease(this.prevLeftClickCount, leftCount)
        : detectNewEvent(this.prevLeftClickSec, leftSec, dtSec);
    const rightTriggered =
      rightCount !== null && this.prevRightClickCount !== null
        ? detectCounterIncrease(this.prevRightClickCount, rightCount)
        : detectNewEvent(this.prevRightClickSec, rightSec, dtSec);

    this.lastPollMs = nowMs;
    this.prevKeyCount = keyCount;
    this.prevLeftClickCount = leftCount;
    this.prevRightClickCount = rightCount;
    this.prevKeySec = keySec;
    this.prevLeftClickSec = leftSec;
    this.prevRightClickSec = rightSec;

    return {
      key: keyTriggered,
      click: leftTriggered || rightTriggered,
    };
  }
}

function sanitizeCount(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value >>> 0 : null;
}

function sanitizeSeconds(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function detectCounterIncrease(prevCount, nowCount) {
  if (prevCount === null || nowCount === null || nowCount === prevCount) return false;
  // Unsigned 32-bit forward delta handles wraparound while rejecting WindowServer resets
  const delta = (nowCount - prevCount) >>> 0;
  return delta > 0 && delta < 0x80000000;
}

function detectNewEvent(prevSec, nowSec, dtSec) {
  if (nowSec === null || prevSec === null) return false;

  // Allow up to 1.25s..2.0s freshness to tolerate macOS 0.5s timestamp quantization,
  // while still rejecting stale readings after long idle or sleep/wake.
  const maxFreshAgeSec = Math.min(Math.max(dtSec + 0.65, 1.25), 2.0);
  if (nowSec > maxFreshAgeSec) return false;

  // Case 1: Elapsed time dropped compared to previous poll (classic new event reset)
  if (nowSec < prevSec - 0.004) return true;

  // Case 2: Rapid consecutive events within adjacent polls where nowSec >= prevSec,
  // but elapsed time grew significantly less than dtSec (implied event timestamp jumped forward)
  if (dtSec > 0 && dtSec <= 0.5) {
    const impliedForwardJump = prevSec + dtSec - nowSec;
    if (impliedForwardJump > 0.012) {
      return true;
    }
  }

  return false;
}

module.exports = {
  GlobalInputActivityTracker,
  detectCounterIncrease,
  detectNewEvent,
};
