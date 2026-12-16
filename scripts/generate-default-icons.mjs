#!/usr/bin/env node
/**
 * Deterministically generates original default icons for 2D Rig Companion:
 *   - electron/app-icon.png  (1024x1024 RGBA, macOS-style rounded app icon)
 *   - electron/tray-icon.png (36x36 RGBA, monochrome silhouette for macOS template image)
 *
 * Uses only `pngjs` (already in devDependencies) with zero randomness.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const ELECTRON_DIR = path.join(PROJECT_ROOT, 'electron');

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

/** Signed distance to a rounded box centered at (cx, cy) with half-extents (hx, hy) and corner radius r. */
function sdRoundedBox(px, py, cx, cy, hx, hy, r) {
  const dx = Math.abs(px - cx) - (hx - r);
  const dy = Math.abs(py - cy) - (hy - r);
  const ox = Math.max(dx, 0);
  const oy = Math.max(dy, 0);
  return Math.hypot(ox, oy) + Math.min(Math.max(dx, dy), 0) - r;
}

/** Signed distance to a circle centered at (cx, cy) with radius r. */
function sdCircle(px, py, cx, cy, r) {
  return Math.hypot(px - cx, py - cy) - r;
}

/** Signed distance to a line segment from (ax, ay) to (bx, by). */
function sdSegment(px, py, ax, ay, bx, by) {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const denom = bax * bax + bay * bay;
  const h = denom > 0 ? clamp((pax * bax + pay * bay) / denom, 0, 1) : 0;
  return Math.hypot(pax - bax * h, pay - bay * h);
}

/** Signed distance to a 4-point sparkle/star centered at (cx, cy). */
function sdSparkle(px, py, cx, cy, size) {
  const dx = Math.abs(px - cx) / size;
  const dy = Math.abs(py - cy) / size;
  // Superellipse with exponent 0.55 creates crisp concave 4-point star
  const d = Math.pow(Math.pow(dx + 1e-6, 0.58) + Math.pow(dy + 1e-6, 0.58), 1 / 0.58) - 1;
  return d * size * 0.45;
}

/** Signed distance to a lower-half arc (smile) centered at (cx, cy) with radius r. */
function sdSmileArc(px, py, cx, cy, r, halfAngleRad, thickness) {
  const dx = px - cx;
  const dy = py - cy;
  const angle = Math.atan2(dx, dy); // 0 = straight down (+y)
  if (Math.abs(angle) <= halfAngleRad) {
    return Math.abs(Math.hypot(dx, dy) - r) - thickness;
  }
  const ex = cx + Math.sin(halfAngleRad) * r * (dx >= 0 ? 1 : -1);
  const ey = cy + Math.cos(halfAngleRad) * r;
  return Math.hypot(px - ex, py - ey) - thickness;
}

/** Alpha-composite straight-alpha foreground (r, g, b, a in 0..1) over premultiplied-like buffer pixel. */
function blendOver(buf, idx, r, g, b, a) {
  if (a <= 0) return;
  const srcA = clamp(a, 0, 1);
  const dstA = buf[idx + 3] / 255;
  const outA = srcA + dstA * (1 - srcA);
  if (outA <= 0) return;
  const dstR = buf[idx] / 255;
  const dstG = buf[idx + 1] / 255;
  const dstB = buf[idx + 2] / 255;
  const outR = (r * srcA + dstR * dstA * (1 - srcA)) / outA;
  const outG = (g * srcA + dstG * dstA * (1 - srcA)) / outA;
  const outB = (b * srcA + dstB * dstA * (1 - srcA)) / outA;
  buf[idx] = Math.round(clamp(outR, 0, 1) * 255);
  buf[idx + 1] = Math.round(clamp(outG, 0, 1) * 255);
  buf[idx + 2] = Math.round(clamp(outB, 0, 1) * 255);
  buf[idx + 3] = Math.round(clamp(outA, 0, 1) * 255);
}

/** Generate 1024x1024 RGBA app icon (macOS-style squircle badge + stylized 2D rig companion emblem). */
function buildAppIconPng() {
  const size = 1024;
  const png = new PNG({ width: size, height: size, colorType: 6 });
  const data = png.data;
  const cx = size * 0.5;
  const cy = size * 0.5;

  // macOS standard icon body: ~824x824 centered inside 1024x1024 canvas
  const halfBox = 412;
  const cornerRadius = 186;

  // Stylized 2D rig mesh control points around the companion portrait
  const rigNodes = [
    [292, 344],
    [732, 344],
    [252, 566],
    [772, 566],
    [354, 748],
    [670, 748],
  ];
  const rigEdges = [
    [0, 2],
    [2, 4],
    [1, 3],
    [3, 5],
    [0, 1],
    [4, 5],
  ];

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const px = x + 0.5;
      const py = y + 0.5;

      // Soft ambient drop shadow beneath the rounded tile
      const shadowDist = sdRoundedBox(px, py, cx, cy + 16, halfBox - 2, halfBox - 2, cornerRadius);
      if (shadowDist > -10 && shadowDist < 60) {
        const shadowAlpha = Math.exp(-Math.max(shadowDist, 0) / 18) * 0.24;
        blendOver(data, idx, 0.04, 0.09, 0.22, shadowAlpha);
      }

      // Main rounded tile SDF
      const boxDist = sdRoundedBox(px, py, cx, cy, halfBox, halfBox, cornerRadius);
      const tileCov = 1 - smoothstep(-1.2, 1.2, boxDist);
      if (tileCov <= 0) continue;

      // Rich sapphire-to-sky diagonal gradient
      const u = clamp((px - (cx - halfBox)) / (halfBox * 2), 0, 1);
      const v = clamp((py - (cy - halfBox)) / (halfBox * 2), 0, 1);
      const gradT = clamp(u * 0.42 + v * 0.72, 0, 1);

      let bgR = lerp(0.11, 0.16, gradT);
      let bgG = lerp(0.24, 0.56, gradT);
      let bgB = lerp(0.68, 0.92, gradT);

      // Soft radial glow behind the companion emblem
      const glowD = Math.hypot((px - cx) / 360, (py - (cy - 40)) / 360);
      const glow = Math.exp(-glowD * glowD * 1.9) * 0.28;
      bgR = clamp(bgR + glow * 0.35, 0, 1);
      bgG = clamp(bgG + glow * 0.72, 0, 1);
      bgB = clamp(bgB + glow * 0.95, 0, 1);

      // Subtle inner rim highlight
      const rim = smoothstep(-18, -3, boxDist) * (1 - smoothstep(-3, 1, boxDist));
      const rimTone = (1 - v) * 0.32 + 0.08;
      bgR = clamp(bgR + rim * rimTone, 0, 1);
      bgG = clamp(bgG + rim * rimTone, 0, 1);
      bgB = clamp(bgB + rim * rimTone, 0, 1);

      blendOver(data, idx, bgR, bgG, bgB, tileCov);

      // Subtle 2D deformation grid arcs/lines (suggesting a 2D rig mesh)
      let wireAlpha = 0;
      for (const [i0, i1] of rigEdges) {
        const dSeg = sdSegment(
          px,
          py,
          rigNodes[i0][0],
          rigNodes[i0][1],
          rigNodes[i1][0],
          rigNodes[i1][1]
        );
        const cov = 1 - smoothstep(2.2, 4.5, dSeg);
        if (cov > wireAlpha) wireAlpha = cov;
      }
      if (wireAlpha > 0) {
        blendOver(data, idx, 0.78, 0.94, 1.0, wireAlpha * 0.26 * tileCov);
      }

      // Rig control handle nodes (small rings + glowing centers)
      for (const [nx, ny] of rigNodes) {
        const dNode = sdCircle(px, py, nx, ny, 14);
        if (dNode < 4) {
          const fillCov = 1 - smoothstep(-1.2, 1.2, dNode);
          blendOver(data, idx, 0.65, 0.95, 1.0, fillCov * 0.85 * tileCov);
          const innerCov = 1 - smoothstep(-1.2, 1.2, sdCircle(px, py, nx, ny, 7));
          blendOver(data, idx, 0.12, 0.34, 0.76, innerCov * 0.9 * tileCov);
        }
      }

      // Companion figure: rounded shoulders / bust
      const bustDist = sdRoundedBox(px, py, cx, 718, 174, 96, 86);
      const bustCov = 1 - smoothstep(-1.4, 1.4, bustDist);
      if (bustCov > 0) {
        const bustShade = lerp(0.96, 0.84, clamp((py - 620) / 180, 0, 1));
        blendOver(data, idx, bustShade * 0.92, bustShade * 0.97, 1.0, bustCov * tileCov);
      }

      // Companion head: soft circle + subtle top-left sheen
      const headCx = cx;
      const headCy = 468;
      const headR = 166;
      const headDist = sdCircle(px, py, headCx, headCy, headR);

      // Subtle neck shadow under head
      const headShadowDist = sdCircle(px, py, headCx, headCy + 16, headR);
      if (bustCov > 0 && headShadowDist < 24) {
        const sh = (1 - smoothstep(-12, 24, headShadowDist)) * 0.16;
        blendOver(data, idx, 0.08, 0.2, 0.48, sh * bustCov * tileCov);
      }

      const headCov = 1 - smoothstep(-1.4, 1.4, headDist);
      if (headCov > 0) {
        const hy = clamp((py - (headCy - headR)) / (headR * 2), 0, 1);
        const hR = lerp(1.0, 0.92, hy);
        const hG = lerp(1.0, 0.96, hy);
        const hB = 1.0;
        blendOver(data, idx, hR, hG, hB, headCov * tileCov);

        // Soft cheek blush circles
        const blushL = sdCircle(px, py, headCx - 86, headCy + 42, 30);
        const blushR = sdCircle(px, py, headCx + 86, headCy + 42, 30);
        const blush = Math.max(
          1 - smoothstep(-8, 22, blushL),
          1 - smoothstep(-8, 22, blushR)
        );
        if (blush > 0) {
          blendOver(data, idx, 1.0, 0.56, 0.68, blush * 0.38 * headCov * tileCov);
        }

        // Expressive oval eyes (deep sapphire with bright catchlights)
        for (const sign of [-1, 1]) {
          const ex = headCx + sign * 58;
          const ey = headCy - 4;
          const eyeDist = Math.hypot((px - ex) / 24, (py - ey) / 32) - 1;
          const eyeCov = 1 - smoothstep(-0.06, 0.06, eyeDist);
          if (eyeCov > 0) {
            const irisGrad = clamp((py - (ey - 32)) / 64, 0, 1);
            blendOver(
              data,
              idx,
              lerp(0.08, 0.16, irisGrad),
              lerp(0.18, 0.44, irisGrad),
              lerp(0.45, 0.86, irisGrad),
              eyeCov * headCov * tileCov
            );
            // Primary white eye catchlight
            const hl1 = 1 - smoothstep(-1.2, 1.2, sdCircle(px, py, ex - 7, ey - 10, 7.5));
            blendOver(data, idx, 1, 1, 1, hl1 * 0.96 * eyeCov * tileCov);
            // Secondary subtle catchlight
            const hl2 = 1 - smoothstep(-1.2, 1.2, sdCircle(px, py, ex + 8, ey + 11, 4));
            blendOver(data, idx, 0.72, 0.96, 1.0, hl2 * 0.82 * eyeCov * tileCov);
          }
        }

        // Gentle smile arc
        const smileDist = sdSmileArc(px, py, headCx, headCy + 28, 36, 0.72, 6.5);
        const smileCov = 1 - smoothstep(-1.2, 1.2, smileDist);
        if (smileCov > 0) {
          blendOver(data, idx, 0.12, 0.25, 0.58, smileCov * headCov * tileCov);
        }
      }

      // Accent 4-point sparkles in top-right and bottom-left of the tile
      const sp1 = 1 - smoothstep(-1.2, 1.2, sdSparkle(px, py, 742, 268, 42));
      if (sp1 > 0) {
        blendOver(data, idx, 0.85, 0.98, 1.0, sp1 * 0.92 * tileCov);
      }
      const sp2 = 1 - smoothstep(-1.2, 1.2, sdSparkle(px, py, 274, 276, 24));
      if (sp2 > 0) {
        blendOver(data, idx, 0.75, 0.96, 1.0, sp2 * 0.78 * tileCov);
      }
    }
  }

  return PNG.sync.write(png);
}

/**
 * Generate 36x36 RGBA monochrome silhouette tray icon (2x Retina for 18x18 pt macOS menu bar).
 * Uses pure black RGB (0, 0, 0) + antialiased alpha so macOS `setTemplateImage(true)` adapts cleanly
 * to light and dark menu bars.
 */
function buildTrayIconPng() {
  const size = 36;
  const png = new PNG({ width: size, height: size, colorType: 6 });
  const data = png.data;
  const cx = size * 0.5;

  // 4x4 supersampling for crisp subpixel antialiasing at small icon size
  const samples = 4;
  const invSamples = 1 / samples;
  const invTotal = 1 / (samples * samples);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let acc = 0;
      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const px = x + (sx + 0.5) * invSamples;
          const py = y + (sy + 0.5) * invSamples;

          // Friendly companion head + compact rounded shoulder silhouette
          const headD = sdCircle(px, py, cx, 14.5, 9.6);
          const bustD = sdRoundedBox(px, py, cx, 28.0, 10.6, 5.4, 5.0);
          // Outer companion silhouette union
          const bodyD = Math.min(headD, bustD);

          // Expressive eye cutouts + tiny smile cutout inside the head
          const eyeLD = Math.hypot((px - (cx - 3.6)) / 1.55, (py - 14.0) / 2.05) - 1;
          const eyeRD = Math.hypot((px - (cx + 3.6)) / 1.55, (py - 14.0) / 2.05) - 1;
          const smileD = sdSmileArc(px, py, cx, 16.0, 2.7, 0.8, 0.72);

          // Tiny rig-sparkle accent at top-right (keeps icon distinct from generic user silhouette)
          const sparkD = sdSparkle(px, py, 29.2, 6.8, 3.2);

          let filled = bodyD <= 0 || sparkD <= 0;
          if (eyeLD <= 0 || eyeRD <= 0 || smileD <= 0) {
            filled = false;
          }
          if (filled) acc += 1;
        }
      }

      const idx = (y * size + x) * 4;
      const alpha = Math.round(clamp(acc * invTotal, 0, 1) * 255);
      data[idx] = 0;
      data[idx + 1] = 0;
      data[idx + 2] = 0;
      data[idx + 3] = alpha;
    }
  }

  return PNG.sync.write(png);
}

function main() {
  fs.mkdirSync(ELECTRON_DIR, { recursive: true });
  const appIconPath = path.join(ELECTRON_DIR, 'app-icon.png');
  const trayIconPath = path.join(ELECTRON_DIR, 'tray-icon.png');

  const appIconBuf = buildAppIconPng();
  const trayIconBuf = buildTrayIconPng();

  fs.writeFileSync(appIconPath, appIconBuf);
  fs.writeFileSync(trayIconPath, trayIconBuf);

  console.log(`[generate-default-icons] Wrote ${path.relative(PROJECT_ROOT, appIconPath)} (${appIconBuf.length} bytes)`);
  console.log(`[generate-default-icons] Wrote ${path.relative(PROJECT_ROOT, trayIconPath)} (${trayIconBuf.length} bytes)`);
}

main();
