/**
 * Browser renderer. Plain canvas2d, no engine, no build step.
 *
 * The brainstorm doc locked in Phaser 3. For the proof of concept this is
 * deliberately not that: a tile grid with stage-swap sprites is ~150 lines of
 * canvas, and going dependency-free means the garden opens in a browser with
 * zero install. `buildScene()` is the seam — everything here consumes a draw
 * list, so swapping in Phaser later touches this file and nothing else. Revisit
 * once we want a camera, tweened growth, or sprite animation.
 */

import { buildScene, LAYER } from './scene.js';
import { packedRect, TILE_SIZE } from '../sim/tiles.js';
import { rngFrom } from '../sim/rng.js';

export function loadSheet(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`could not load tilesheet: ${url}`));
    img.src = url;
  });
}

const DRY_FILTER = 'saturate(0.15) brightness(0.92)';

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} world
 * @param {HTMLImageElement} sheet packed tilemap (no gutter)
 */
export function drawWorld(ctx, world, sheet, { scale = 3 } = {}) {
  const scene = buildScene(world);
  const px = TILE_SIZE * scale;

  ctx.canvas.width = scene.w * px;
  ctx.canvas.height = scene.h * px;
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);

  drawField(ctx, world, scene, px);

  for (const item of scene.items) {
    const src = packedRect(item.tile);

    ctx.save();
    // Soil says "dry" with its own pale tiles, so only living things get the
    // drained-colour filter. Filtering the soil too would double up.
    if (item.dim > 0.6 && item.layer !== LAYER.SOIL) ctx.filter = DRY_FILTER;
    if (item.locked) ctx.globalAlpha = 0.8;
    ctx.drawImage(sheet, src.x, src.y, src.w, src.h, item.x * px, item.y * px, px, px);
    ctx.restore();

    // `ripe` stays true on a harvested crop, so gate the glow on the live stage.
    if (item.stage === 4) drawRipeGlow(ctx, item.x * px, item.y * px, px);
    if (item.monument) drawMonument(ctx, item.x * px, item.y * px, px);
  }

  for (const r of scene.locked || []) drawLocked(ctx, r, px);
  if (scene.weather === 'rain') drawRain(ctx, world, px);
  return scene;
}

/**
 * Flat grass fill plus seeded speckle, in place of a tiled ground layer.
 * Speckles are drawn at source-pixel resolution so they stay crisp and
 * on-grid at any scale.
 */
function drawField(ctx, world, scene, px) {
  const { width, height } = ctx.canvas;
  ctx.save();
  ctx.fillStyle = scene.palette.grass;
  ctx.fillRect(0, 0, width, height);

  const unit = px / TILE_SIZE;
  const rand = rngFrom(`${world.seed}|speckle`);
  for (let i = 0; i < scene.w * scene.h * 2.2; i++) {
    const gx = Math.floor(rand() * scene.w * TILE_SIZE);
    const gy = Math.floor(rand() * scene.h * TILE_SIZE);
    const r = rand();
    if (r < 0.45) continue;
    ctx.fillStyle = r < 0.78 ? scene.palette.grassLight : scene.palette.grassDark;
    const size = r < 0.9 ? 1 : 2;
    ctx.fillRect(gx * unit, gy * unit, size * unit, size * unit);
  }
  ctx.restore();
}

function drawRipeGlow(ctx, x, y, px) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const g = ctx.createRadialGradient(x + px / 2, y + px / 2, 0, x + px / 2, y + px / 2, px * 0.8);
  g.addColorStop(0, 'rgba(255, 214, 102, 0.42)');
  g.addColorStop(1, 'rgba(255, 214, 102, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(x - px / 2, y - px / 2, px * 2, px * 2);
  ctx.restore();
}

/** Land you haven't bought yet: shaded, so the map reads as "room to grow". */
function drawLocked(ctx, r, px) {
  ctx.save();
  ctx.fillStyle = 'rgba(10, 16, 12, 0.34)';
  ctx.fillRect(r.x * px, r.y * px, r.w * px, r.h * px);
  ctx.restore();
}

function drawMonument(ctx, x, y, px) {
  ctx.save();
  ctx.globalAlpha = 0.5;
  ctx.strokeStyle = '#9be59b';
  ctx.lineWidth = Math.max(1, px / 16);
  ctx.strokeRect(x + px * 0.1, y + px * 0.1, px * 0.8, px * 0.8);
  ctx.restore();
}

/**
 * The Kenney pack has no weather art, so rain is drawn. Seeded on the day so a
 * replayed frame produces exactly the same rainfall.
 */
function drawRain(ctx, world, px) {
  const rand = rngFrom(`${world.seed}|raindraw|${world.day}`);
  const { width, height } = ctx.canvas;
  ctx.save();
  ctx.fillStyle = 'rgba(60, 90, 140, 0.14)';
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = 'rgba(190, 218, 255, 0.45)';
  ctx.lineWidth = Math.max(1, px / 22);
  for (let i = 0; i < 220; i++) {
    const x = rand() * width;
    const y = rand() * height;
    const len = px * 0.5;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x - len * 0.3, y + len);
    ctx.stroke();
  }
  ctx.restore();
}

/** Which scene item sits under a pixel, topmost first. For click-to-inspect. */
export function pickAt(scene, canvasX, canvasY, scale = 3) {
  const px = TILE_SIZE * scale;
  const tx = Math.floor(canvasX / px);
  const ty = Math.floor(canvasY / px);
  return (
    [...scene.items]
      .reverse()
      .find((i) => i.x === tx && i.y === ty && i.layer >= LAYER.SOIL) || null
  );
}
