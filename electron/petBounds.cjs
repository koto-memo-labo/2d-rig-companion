'use strict';

const DEFAULT_PET_WIDTH = 340;
const DEFAULT_PET_HEIGHT = 460;
const MIN_PET_WIDTH = 180;
const MAX_PET_WIDTH = 900;
const PET_ASPECT_RATIO = DEFAULT_PET_WIDTH / DEFAULT_PET_HEIGHT;
const DEFAULT_MARGIN = 24;
const DEFAULT_CHAT_OVERLAY_WIDTH = 320;
const DEFAULT_CHAT_OVERLAY_HEIGHT = 300;
const CHAT_OVERLAY_HEAD_OVERLAP = 16;
const CHAT_OVERLAY_SIDE_GAP = 8;

function clampPetSize(width, _height) {
  const safeW = Number.isFinite(width) ? width : DEFAULT_PET_WIDTH;
  const clampedW = Math.round(Math.max(MIN_PET_WIDTH, Math.min(MAX_PET_WIDTH, safeW)));
  const clampedH = Math.round(clampedW / PET_ASPECT_RATIO);
  return { width: clampedW, height: clampedH };
}

function getDefaultBounds(primaryWorkArea) {
  const area = primaryWorkArea || { x: 0, y: 0, width: 1280, height: 720 };
  return {
    x: Math.round(area.x + area.width - DEFAULT_PET_WIDTH - DEFAULT_MARGIN),
    y: Math.round(area.y + area.height - DEFAULT_PET_HEIGHT - DEFAULT_MARGIN),
    width: DEFAULT_PET_WIDTH,
    height: DEFAULT_PET_HEIGHT,
  };
}

function intersectionArea(a, b) {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  if (x2 <= x1 || y2 <= y1) return 0;
  return (x2 - x1) * (y2 - y1);
}

function validateBoundsOnDisplays(saved, displays, primaryWorkArea) {
  if (
    !saved ||
    !Number.isFinite(saved.x) ||
    !Number.isFinite(saved.y) ||
    !Number.isFinite(saved.width) ||
    !Number.isFinite(saved.height)
  ) {
    return getDefaultBounds(primaryWorkArea);
  }

  const size = clampPetSize(saved.width, saved.height);
  const candidate = {
    x: Math.round(saved.x),
    y: Math.round(saved.y),
    width: size.width,
    height: size.height,
  };

  const totalArea = candidate.width * candidate.height;
  const list = Array.isArray(displays) && displays.length > 0 ? displays : [primaryWorkArea];
  let visibleArea = 0;
  for (const area of list) {
    if (!area) continue;
    visibleArea += intersectionArea(candidate, area);
  }

  if (totalArea > 0 && visibleArea / totalArea >= 0.25) {
    return candidate;
  }

  return getDefaultBounds(primaryWorkArea);
}

function scaleBoundsFromBottomCenter(bounds, factor) {
  const anchorX = bounds.x + bounds.width / 2;
  const anchorY = bounds.y + bounds.height;
  const nextSize = clampPetSize(bounds.width * factor, bounds.height * factor);
  return {
    x: Math.round(anchorX - nextSize.width / 2),
    y: Math.round(anchorY - nextSize.height),
    width: nextSize.width,
    height: nextSize.height,
  };
}

function scaleBoundsFromTopLeft(bounds, targetWidth) {
  const nextSize = clampPetSize(targetWidth, targetWidth / PET_ASPECT_RATIO);
  return {
    x: Math.round(bounds.x),
    y: Math.round(bounds.y),
    width: nextSize.width,
    height: nextSize.height,
  };
}

function clampNumber(value, min, max) {
  if (max < min) return min;
  return Math.max(min, Math.min(max, value));
}

function computeChatOverlayBounds(petBounds, overlaySize, workArea) {
  const area =
    workArea &&
    Number.isFinite(workArea.x) &&
    Number.isFinite(workArea.y) &&
    Number.isFinite(workArea.width) &&
    Number.isFinite(workArea.height)
      ? workArea
      : { x: 0, y: 0, width: 1280, height: 720 };

  const pet =
    petBounds &&
    Number.isFinite(petBounds.x) &&
    Number.isFinite(petBounds.y) &&
    Number.isFinite(petBounds.width) &&
    Number.isFinite(petBounds.height)
      ? petBounds
      : getDefaultBounds(area);

  const width = Math.max(
    1,
    Math.round(
      overlaySize && Number.isFinite(overlaySize.width) && overlaySize.width > 0
        ? overlaySize.width
        : DEFAULT_CHAT_OVERLAY_WIDTH
    )
  );
  const height = Math.max(
    1,
    Math.round(
      overlaySize && Number.isFinite(overlaySize.height) && overlaySize.height > 0
        ? overlaySize.height
        : DEFAULT_CHAT_OVERLAY_HEIGHT
    )
  );

  // Default: centered right above the pet's head
  let x = pet.x + (pet.width - width) / 2;
  let y = pet.y - height + CHAT_OVERLAY_HEAD_OVERLAP;

  // If top edge overflows workArea.y, fall back to whichever side has more space
  if (y < area.y) {
    const spaceLeft = pet.x - area.x;
    const spaceRight = area.x + area.width - (pet.x + pet.width);
    if (spaceLeft >= spaceRight) {
      x = pet.x - width - CHAT_OVERLAY_SIDE_GAP;
    } else {
      x = pet.x + pet.width + CHAT_OVERLAY_SIDE_GAP;
    }
    y = Math.max(area.y, pet.y + 8);
  }

  const clampedX = Math.round(clampNumber(x, area.x, area.x + area.width - width));
  const clampedY = Math.round(clampNumber(y, area.y, area.y + area.height - height));

  return {
    x: clampedX,
    y: clampedY,
    width,
    height,
  };
}

module.exports = {
  DEFAULT_PET_WIDTH,
  DEFAULT_PET_HEIGHT,
  MIN_PET_WIDTH,
  MAX_PET_WIDTH,
  PET_ASPECT_RATIO,
  DEFAULT_MARGIN,
  DEFAULT_CHAT_OVERLAY_WIDTH,
  DEFAULT_CHAT_OVERLAY_HEIGHT,
  clampPetSize,
  getDefaultBounds,
  validateBoundsOnDisplays,
  scaleBoundsFromBottomCenter,
  scaleBoundsFromTopLeft,
  computeChatOverlayBounds,
};
