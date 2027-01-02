import { UserSettings, keyCodeLabel } from "../core/settings";
import { ArenaWorld } from "../game/world";
import {
  BossKind,
  Difficulty,
  GameMode,
  HudNotice,
  HudNoticeKind,
  NpcArchetype,
  PickupGroup,
  PickupKind,
  Vec2,
  bossName,
  bossSubtitle,
  difficultyLabel,
  findPickupMeta,
  gameModeLabel,
} from "../game/types";
import { WebGLEngine } from "../render/webglEngine";

const FONT_TITLE = '"Cinzel", Georgia, serif';
const FONT_UI = '"Noto Sans", system-ui, -apple-system, sans-serif';

const kGoldBright = "#ffe48f";
const kGoldAntique = "#e8c258";
const kGoldMuted = "rgba(158, 125, 52, 0.78)";
const kTealArcane = "#32d4dc";
const kTealBright = "#8cf4fa";
const kRubyBright = "#ff4d7c";
const kRubyCore = "#f2245c";
const kRubyDeep = "#820d30";
const kRubySpec = "#ffebf2";
const kAmberFire = "#ff8a24";
const kSolarGold = "#ffd24a";
const kTextIvory = "#f8f6ee";
const kTextSlate = "rgba(155, 176, 196, 0.92)";
const kAshBreak = "#d93846";

interface ScorePip {
  delta: number;
  age: number;
  jitterX: number;
  active: boolean;
}

interface FlyingScorePop {
  worldPos: Vec2;
  points: number;
  label: string;
  group: PickupGroup;
  age: number;
  duration: number;
  active: boolean;
}

const enum CalloutKind {
  None = 0,
  StreakBroken = 1,
  PickupTreasure = 2,
  PickupAttack = 3,
  PickupControl = 4,
  PickupTempo = 5,
  HeartCollected = 6,
  HeartSpawned = 7,
  Overdrive25 = 8,
  HeartRevive = 9,
  CastigoHint = 10,
  BossAlert = 11,
  BossExecute = 12,
  BossVictory = 13,
}

function pickupGroupHex(g: PickupGroup): { title: string; sub: string; rule: string; pillBg: string } {
  switch (g) {
    case PickupGroup.Treasure:
      return { title: "#ffe57a", sub: "#fff3c2", rule: "#e8b938", pillBg: "rgba(38, 28, 6, 0.78)" };
    case PickupGroup.Attack:
      return { title: "#ff9a3d", sub: "#ffd4a6", rule: "#f55a1f", pillBg: "rgba(42, 16, 8, 0.78)" };
    case PickupGroup.Control:
      return { title: "#7df0ff", sub: "#ccf9ff", rule: "#2cc6e8", pillBg: "rgba(8, 28, 42, 0.78)" };
    case PickupGroup.Tempo:
      return { title: "#7bffbe", sub: "#d7ffe9", rule: "#a85cff", pillBg: "rgba(18, 16, 40, 0.78)" };
  }
}

interface HudCallout {
  kind: CalloutKind;
  title: string;
  sub: string;
  age: number;
  duration: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function easeOutCubic(t: number): number {
  const u = 1 - clamp(t, 0, 1);
  return 1 - u * u * u;
}

function easeInQuad(t: number): number {
  const c = clamp(t, 0, 1);
  return c * c;
}

export function formatDuration(seconds: number): string {
  const totalTenths = Math.round(Math.max(0, seconds) * 10);
  const mins = Math.floor(totalTenths / 600);
  const secs = Math.floor(totalTenths / 10) % 60;
  const tenths = totalTenths % 10;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${tenths}`;
}

function diffColor(d: Difficulty): string {
  if (d === Difficulty.Easy) return "#5ce08a";
  if (d === Difficulty.Hard) return "#f25454";
  if (d === Difficulty.Hardcore) return "#c77dff";
  return "#f2b438";
}

function drawDiamond(ctx: CanvasRenderingContext2D, cx: number, cy: number, rx: number, ry: number, color: string): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(cx, cy - ry);
  ctx.lineTo(cx + rx, cy);
  ctx.lineTo(cx, cy + ry);
  ctx.lineTo(cx - rx, cy);
  ctx.closePath();
  ctx.fill();
}

function drawSoftBackdrop(ctx: CanvasRenderingContext2D, cx: number, cy: number, rx: number, ry: number, maxAlpha = 0.42): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(rx, ry);
  const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  grad.addColorStop(0, `rgba(4, 9, 15, ${maxAlpha.toFixed(3)})`);
  grad.addColorStop(0.55, `rgba(4, 9, 15, ${(maxAlpha * 0.48).toFixed(3)})`);
  grad.addColorStop(1, "rgba(4, 9, 15, 0)");
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, 1, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawOutlinedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  font: string,
  color: string,
  align: CanvasTextAlign = "left",
  alpha = 1
): void {
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.font = font;
  ctx.textAlign = align;
  ctx.textBaseline = "top";
  ctx.fillStyle = "rgba(4, 8, 14, 0.62)";
  ctx.fillText(text, x - 1, y + 1);
  ctx.fillText(text, x + 1, y - 1);
  ctx.fillStyle = "rgba(4, 8, 14, 0.90)";
  ctx.fillText(text, x + 1.5, y + 2);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
  ctx.restore();
}

function drawFiligreeRule(ctx: CanvasRenderingContext2D, cx: number, y: number, halfW: number, color: string, alpha = 1): void {
  if (halfW < 10) return;
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(cx - halfW, y);
  ctx.lineTo(cx - 6, y - 1.5);
  ctx.lineTo(cx - 6, y + 1.5);
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(cx + halfW, y);
  ctx.lineTo(cx + 6, y + 1.5);
  ctx.lineTo(cx + 6, y - 1.5);
  ctx.closePath();
  ctx.fill();

  drawDiamond(ctx, cx, y, 4.5, 3.2, kGoldBright);
  ctx.restore();
}

function drawRubyHeart(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  baseR: number,
  scale = 1,
  alpha = 1,
  emptySocket = false
): void {
  const r = baseR * scale;
  const P = (dx: number, dy: number): [number, number] => [cx + dx * r, cy + dy * r];
  const C = P(0, -0.34);
  const LT = P(-0.48, -0.84);
  const LO = P(-0.98, -0.32);
  const LB = P(-0.62, 0.30);
  const RT = P(0.48, -0.84);
  const RO = P(0.98, -0.32);
  const RB = P(0.62, 0.30);
  const B = P(0, 0.96);
  const M = P(0, -0.02);

  const fillPoly = (pts: [number, number][], col: string) => {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; ++i) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
    ctx.fill();
  };

  ctx.save();
  ctx.globalAlpha *= alpha;

  if (emptySocket) {
    fillPoly([C, LT, LO, LB, B, RB, RO, RT], "rgba(28, 12, 20, 0.91)");
    ctx.strokeStyle = kGoldMuted;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    const rim = [LT, LO, LB, B, RB, RO, RT, C];
    ctx.moveTo(rim[0][0], rim[0][1]);
    for (let i = 1; i < rim.length; ++i) ctx.lineTo(rim[i][0], rim[i][1]);
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
    return;
  }

  // Soft crimson ambient aura
  ctx.fillStyle = "rgba(242, 36, 92, 0.18)";
  ctx.beginPath();
  ctx.arc(cx, cy, r * 1.32, 0, Math.PI * 2);
  ctx.fill();

  // Dark silhouette contour
  const Po = (dx: number, dy: number): [number, number] => [cx + dx * r * 1.16, cy + dy * r * 1.16];
  fillPoly([Po(0, -0.34), Po(-0.48, -0.84), Po(-0.98, -0.32), Po(-0.62, 0.30), Po(0, 0.96), Po(0.62, 0.30), Po(0.98, -0.32), Po(0.48, -0.84)], "rgba(10, 5, 14, 0.94)");

  // 4 ruby facets
  fillPoly([C, LT, LO, M], kRubyBright);
  fillPoly([C, M, RO, RT], "#e81a52");
  fillPoly([M, LO, LB, B], "#b6103e");
  fillPoly([M, B, RB, RO], kRubyDeep);

  // Center table + specular glint
  drawDiamond(ctx, cx, cy + 0.02 * r, r * 0.4, r * 0.36, kRubyCore);
  drawDiamond(ctx, cx - 0.44 * r, cy - 0.48 * r, r * 0.18, r * 0.15, kRubySpec);
  ctx.fillStyle = kRubySpec;
  ctx.beginPath();
  ctx.arc(cx - 0.22 * r, cy - 0.56 * r, Math.max(0.8, r * 0.07), 0, Math.PI * 2);
  ctx.fill();

  // Gold bezel rim + top clasp
  ctx.strokeStyle = "rgba(232, 194, 88, 0.85)";
  ctx.lineWidth = 1.3;
  const rim = [LT, LO, LB, B, RB, RO, RT, C];
  ctx.beginPath();
  ctx.moveTo(rim[0][0], rim[0][1]);
  for (let i = 1; i < rim.length; ++i) ctx.lineTo(rim[i][0], rim[i][1]);
  ctx.closePath();
  ctx.stroke();

  ctx.fillStyle = kGoldBright;
  ctx.beginPath();
  ctx.arc(C[0], C[1], Math.max(1.2, r * 0.13), 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function drawFireballIcon(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number, ready: boolean): void {
  const r = size * 0.24;
  ctx.save();
  ctx.globalAlpha *= ready ? 1 : 0.42;
  ctx.fillStyle = "#f24c0a";
  ctx.beginPath();
  ctx.moveTo(cx - size * 0.36, cy - size * 0.02);
  ctx.lineTo(cx + size * 0.06, cy - size * 0.20);
  ctx.lineTo(cx + size * 0.28, cy);
  ctx.lineTo(cx + size * 0.04, cy + size * 0.20);
  ctx.closePath();
  ctx.fill();

  const circ = (x: number, y: number, rad: number, col: string) => {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();
  };
  circ(cx - size * 0.18, cy + size * 0.08, r * 0.48, "#f24c0a");
  circ(cx - size * 0.04, cy - size * 0.10, r * 0.52, "#ff9e1a");
  circ(cx + size * 0.12, cy, r * 0.92, "#f24c0a");
  circ(cx + size * 0.14, cy, r * 0.66, "#ff9e1a");
  circ(cx + size * 0.16, cy, r * 0.36, "#fff5b8");
  ctx.restore();
}

function drawArcaneShiftIcon(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number, ready: boolean): void {
  ctx.save();
  ctx.globalAlpha *= ready ? 1 : 0.42;
  ctx.strokeStyle = "#2ec7f5";
  ctx.lineWidth = 2.0;
  ctx.beginPath();
  ctx.arc(cx - size * 0.22, cy, size * 0.14, 0, Math.PI * 2);
  ctx.stroke();

  ctx.lineWidth = 4.0;
  ctx.beginPath();
  ctx.moveTo(cx - size * 0.18, cy);
  ctx.lineTo(cx + size * 0.18, cy);
  ctx.stroke();

  ctx.strokeStyle = "#c2f7ff";
  ctx.lineWidth = 2.0;
  ctx.beginPath();
  ctx.moveTo(cx - size * 0.08, cy);
  ctx.lineTo(cx + size * 0.20, cy);
  ctx.stroke();

  ctx.fillStyle = "#2ec7f5";
  ctx.beginPath();
  ctx.moveTo(cx + size * 0.34, cy);
  ctx.lineTo(cx + size * 0.08, cy - size * 0.22);
  ctx.lineTo(cx + size * 0.08, cy + size * 0.22);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = "#c2f7ff";
  ctx.beginPath();
  ctx.arc(cx + size * 0.16, cy, size * 0.08, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawLolFlashIcon(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number, ready: boolean): void {
  ctx.save();
  ctx.globalAlpha *= ready ? 1 : 0.42;
  for (let k = 0; k < 2; ++k) {
    const rot = k === 0 ? 0 : Math.PI * 0.25;
    const rLong = size * (k === 0 ? 0.39 : 0.24);
    const rMid = size * (k === 0 ? 0.10 : 0.075);
    ctx.fillStyle = k === 0 ? "#fadb24" : "#fffcd1";
    ctx.beginPath();
    for (let i = 0; i < 8; ++i) {
      const ang = rot + i * (Math.PI * 0.25);
      const rad = i % 2 === 0 ? rLong : rMid;
      const px = cx + Math.cos(ang) * rad;
      const py = cy + Math.sin(ang) * rad;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
  }
  ctx.fillStyle = "#fffcd1";
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.11, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawChaosIcon(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number, ready: boolean): void {
  ctx.save();
  ctx.globalAlpha *= ready ? 1 : 0.40;
  ctx.strokeStyle = "#fa2e1f";
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.33, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = "#ff8f1a";
  ctx.lineWidth = 2.8;
  for (let i = 0; i < 8; ++i) {
    const ang = i * (Math.PI * 0.25) + 0.2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(ang) * size * 0.10, cy + Math.sin(ang) * size * 0.10);
    ctx.lineTo(cx + Math.cos(ang) * size * 0.38, cy + Math.sin(ang) * size * 0.38);
    ctx.stroke();
  }
  const circ = (rad: number, col: string) => {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.fill();
  };
  circ(size * 0.19, "#fa2e1f");
  circ(size * 0.12, "#ff8f1a");
  circ(size * 0.065, "#fff2ad");
  ctx.restore();
}

function drawWaterBoltIcon(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number, ready: boolean): void {
  const r = size * 0.24;
  ctx.save();
  ctx.globalAlpha *= ready ? 1 : 0.42;
  ctx.fillStyle = "#128ae0";
  ctx.beginPath();
  ctx.moveTo(cx - size * 0.36, cy);
  ctx.lineTo(cx + size * 0.05, cy - size * 0.22);
  ctx.lineTo(cx + size * 0.28, cy);
  ctx.lineTo(cx + size * 0.05, cy + size * 0.22);
  ctx.closePath();
  ctx.fill();
  const circ = (x: number, y: number, rad: number, col: string) => {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();
  };
  circ(cx + size * 0.11, cy, r * 0.92, "#1ea6f5");
  circ(cx + size * 0.13, cy, r * 0.62, "#6ce5ff");
  circ(cx + size * 0.15, cy - r * 0.12, r * 0.30, "#eefcff");
  ctx.restore();
}

function drawStormChaosIcon(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number, ready: boolean): void {
  ctx.save();
  ctx.globalAlpha *= ready ? 1 : 0.40;
  ctx.strokeStyle = "#3ad8ff";
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.33, 0, Math.PI * 2);
  ctx.stroke();

  // Jagged cyan lightning bolt right through center
  ctx.fillStyle = "#d9fbff";
  ctx.beginPath();
  ctx.moveTo(cx + size * 0.06, cy - size * 0.32);
  ctx.lineTo(cx - size * 0.14, cy + size * 0.02);
  ctx.lineTo(cx + size * 0.01, cy + size * 0.02);
  ctx.lineTo(cx - size * 0.08, cy + size * 0.34);
  ctx.lineTo(cx + size * 0.16, cy - size * 0.04);
  ctx.lineTo(cx + size * 0.01, cy - size * 0.04);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawCastigoIcon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  unlocked: boolean,
  inRange: boolean
): void {
  ctx.save();
  ctx.globalAlpha *= unlocked ? (inRange ? 1.0 : 0.78) : 0.34;
  // Sky-to-ground Smite judgment bolt!
  ctx.fillStyle = inRange ? "#ffd24a" : "#ff8a24";
  ctx.beginPath();
  ctx.moveTo(cx + size * 0.08, cy - size * 0.38);
  ctx.lineTo(cx - size * 0.16, cy + size * 0.03);
  ctx.lineTo(cx + size * 0.02, cy + size * 0.03);
  ctx.lineTo(cx - size * 0.10, cy + size * 0.38);
  ctx.lineTo(cx + size * 0.19, cy - size * 0.04);
  ctx.lineTo(cx + size * 0.02, cy - size * 0.04);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = "#fffbe0";
  ctx.beginPath();
  ctx.moveTo(cx + size * 0.05, cy - size * 0.25);
  ctx.lineTo(cx - size * 0.07, cy + size * 0.01);
  ctx.lineTo(cx + size * 0.03, cy + size * 0.01);
  ctx.lineTo(cx - size * 0.04, cy + size * 0.24);
  ctx.lineTo(cx + size * 0.10, cy - size * 0.03);
  ctx.lineTo(cx + size * 0.01, cy - size * 0.03);
  ctx.closePath();
  ctx.fill();

  // Horizontal judgment slash
  ctx.strokeStyle = inRange ? "#fffbe0" : "#ffd24a";
  ctx.lineWidth = 2.0;
  ctx.beginPath();
  ctx.moveTo(cx - size * 0.24, cy + size * 0.20);
  ctx.lineTo(cx + size * 0.24, cy + size * 0.20);
  ctx.stroke();
  ctx.restore();
}

function drawCastigoMedallion(
  ctx: CanvasRenderingContext2D,
  left: number,
  top: number,
  boxSize: number,
  keyLabel: string,
  unlocked: boolean,
  inRange: boolean,
  denyFlash: number,
  tNow: number
): void {
  const cx = left + boxSize * 0.5;
  const cy = top + boxSize * 0.5;
  const rad = boxSize * 0.5;
  const readyNow = unlocked && inRange;

  ctx.fillStyle = "rgba(2, 6, 11, 0.58)";
  ctx.beginPath();
  ctx.arc(cx + 1.5, cy + 3, rad + 2.5, 0, Math.PI * 2);
  ctx.fill();

  if (readyNow) {
    const pulse = 0.5 + 0.5 * Math.sin(tNow * 14);
    ctx.fillStyle = `rgba(255, 210, 74, ${(0.24 + 0.22 * pulse).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(cx, cy, rad + 6 + pulse * 5, 0, Math.PI * 2);
    ctx.fill();
  } else if (unlocked) {
    const pulse = 0.5 + 0.5 * Math.sin(tNow * 7.5);
    ctx.fillStyle = `rgba(255, 138, 36, ${(0.18 + 0.14 * pulse).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(cx, cy, rad + 3 + pulse * 2.5, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = readyNow
    ? "rgba(48, 34, 8, 0.86)"
    : unlocked
      ? "rgba(38, 18, 10, 0.78)"
      : "rgba(16, 18, 26, 0.70)";
  ctx.beginPath();
  ctx.arc(cx, cy, rad, 0, Math.PI * 2);
  ctx.fill();

  const ringCol =
    denyFlash > 0.05
      ? kRubyBright
      : readyNow
        ? kGoldBright
        : unlocked
          ? kAmberFire
          : "rgba(126, 116, 98, 0.52)";
  ctx.strokeStyle = ringCol;
  ctx.lineWidth = readyNow ? 2.6 : unlocked ? 2.0 : 1.3;
  ctx.beginPath();
  ctx.arc(cx, cy, rad, 0, Math.PI * 2);
  ctx.stroke();

  drawCastigoIcon(ctx, cx, cy, boxSize * 0.9, unlocked, inRange);

  if (!unlocked) {
    drawOutlinedText(ctx, "<=300", cx, cy - 7, `700 12px ${FONT_UI}`, "#ffe098", "center");
  } else if (!inRange) {
    drawOutlinedText(ctx, "RANGO", cx, cy - 6, `700 10.5px ${FONT_UI}`, kAmberFire, "center");
  }

  drawOutlinedText(
    ctx,
    "CASTIGO",
    cx,
    top - 14,
    `700 10px ${FONT_UI}`,
    readyNow ? kGoldBright : unlocked ? kAmberFire : kTextSlate,
    "center"
  );

  const shortKey = keyLabel.slice(0, 4);
  const kRad = Math.max(10.5, shortKey.length * 4 + 5.5);
  const ky = top + boxSize - 1;
  ctx.fillStyle = "rgba(6, 12, 20, 0.88)";
  ctx.beginPath();
  ctx.arc(cx, ky, kRad, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = readyNow ? kGoldBright : unlocked ? kAmberFire : "rgba(90, 106, 122, 0.55)";
  ctx.lineWidth = 1.2;
  ctx.stroke();
  drawOutlinedText(ctx, shortKey, cx, ky - 7, `700 12px ${FONT_UI}`, readyNow ? kGoldBright : unlocked ? kAmberFire : "#96a4b4", "center");
}

function drawSkillMedallion(
  ctx: CanvasRenderingContext2D,
  left: number,
  top: number,
  boxSize: number,
  keyLabel: string,
  cdLeft: number,
  cdMax: number,
  iconKind: number,
  readyFlash: number,
  isElectroCoop = false
): void {
  const cx = left + boxSize * 0.5;
  const cy = top + boxSize * 0.5;
  const rad = boxSize * 0.5;
  const ready = cdLeft <= 0.001;

  // Soft ground shadow
  ctx.fillStyle = "rgba(2, 6, 11, 0.52)";
  ctx.beginPath();
  ctx.arc(cx + 1.5, cy + 3, rad + 2.5, 0, Math.PI * 2);
  ctx.fill();

  // Translucent dark-glass medallion
  ctx.fillStyle =
    iconKind === 3
      ? (isElectroCoop ? `rgba(10, 26, 40, ${ready ? 0.72 : 0.58})` : `rgba(34, 10, 16, ${ready ? 0.69 : 0.58})`)
      : `rgba(8, 18, 30, ${ready ? 0.66 : 0.56})`;
  ctx.beginPath();
  ctx.arc(cx, cy, rad, 0, Math.PI * 2);
  ctx.fill();

  // Thin crisp rim
  let ringCol = ready ? (isElectroCoop && iconKind === 0 ? "rgba(72, 224, 255, 0.84)" : "rgba(232, 194, 88, 0.72)") : "rgba(110, 128, 148, 0.38)";
  if (ready && iconKind === 1) ringCol = "rgba(50, 212, 220, 0.80)";
  if (ready && iconKind === 2) ringCol = "rgba(255, 210, 74, 0.85)";
  if (ready && iconKind === 3) ringCol = isElectroCoop ? "rgba(88, 228, 255, 0.88)" : "rgba(255, 138, 36, 0.85)";
  ctx.strokeStyle = ringCol;
  ctx.lineWidth = ready ? 1.8 : 1.1;
  ctx.beginPath();
  ctx.arc(cx, cy, rad, 0, Math.PI * 2);
  ctx.stroke();

  if (iconKind === 0) {
    if (isElectroCoop) drawWaterBoltIcon(ctx, cx, cy, boxSize * 0.9, ready);
    else drawFireballIcon(ctx, cx, cy, boxSize * 0.9, ready);
  }
  else if (iconKind === 1) drawArcaneShiftIcon(ctx, cx, cy, boxSize * 0.9, ready);
  else if (iconKind === 2) drawLolFlashIcon(ctx, cx, cy, boxSize * 0.9, ready);
  else {
    if (isElectroCoop) drawStormChaosIcon(ctx, cx, cy, boxSize * 0.9, ready);
    else drawChaosIcon(ctx, cx, cy, boxSize * 0.9, ready);
  }

  if (!ready && cdMax > 0.001) {
    const frac = clamp(cdLeft / cdMax, 0, 1);
    ctx.fillStyle = "rgba(4, 9, 16, 0.62)";
    ctx.beginPath();
    ctx.arc(cx, cy, rad - 1, 0, Math.PI * 2);
    ctx.fill();

    const startA = -Math.PI * 0.5;
    const endA = startA + (1 - frac) * Math.PI * 2;
    ctx.strokeStyle = iconKind === 1 ? kTealBright : kGoldBright;
    ctx.lineWidth = 2.3;
    ctx.beginPath();
    ctx.arc(cx, cy, rad, startA, endA);
    ctx.stroke();

    const cdText = cdLeft >= 9.95 ? String(Math.ceil(cdLeft)) : cdLeft.toFixed(1);
    drawOutlinedText(ctx, cdText, cx, cy - 10, `700 18px ${FONT_UI}`, kTextIvory, "center");
  }

  if (readyFlash > 0.01) {
    const p = 1 - clamp(readyFlash / 0.35, 0, 1);
    ctx.save();
    ctx.globalAlpha = 1 - p;
    ctx.strokeStyle = iconKind === 3 ? kAmberFire : kGoldBright;
    ctx.lineWidth = 2.2 * (1 - p) + 0.5;
    ctx.beginPath();
    ctx.arc(cx, cy, rad + p * 8, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // Minimalist round key pill tucked cleanly at bottom of medallion
  const shortKey = keyLabel.slice(0, 4);
  const kRad = Math.max(10.5, shortKey.length * 4 + 5.5);
  const ky = top + boxSize - 1;
  ctx.fillStyle = "rgba(6, 12, 20, 0.84)";
  ctx.beginPath();
  ctx.arc(cx, ky, kRad, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = ready ? "rgba(232, 194, 88, 0.78)" : "rgba(90, 106, 122, 0.50)";
  ctx.lineWidth = 1;
  ctx.stroke();
  drawOutlinedText(ctx, shortKey, cx, ky - 7, `700 12px ${FONT_UI}`, ready ? kGoldBright : "#96a4b4", "center");
}

function drawTargetIcon(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string): void {
  drawDiamond(ctx, cx, cy, r * 0.72, r * 0.72, color);
  drawDiamond(ctx, cx, cy, r * 0.34, r * 0.34, "#08101a");
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cx - r * 1.15, cy); ctx.lineTo(cx - r * 0.55, cy);
  ctx.moveTo(cx + r * 0.55, cy); ctx.lineTo(cx + r * 1.15, cy);
  ctx.moveTo(cx, cy - r * 1.15); ctx.lineTo(cx, cy - r * 0.55);
  ctx.moveTo(cx, cy + r * 0.55); ctx.lineTo(cx, cy + r * 1.15);
  ctx.stroke();
}

function drawStrideChevrons(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, color: string): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.9;
  for (let i = 0; i < 2; ++i) {
    const ox = i === 0 ? -s * 0.45 : s * 0.30;
    ctx.beginPath();
    ctx.moveTo(cx + ox - s * 0.4, cy - s * 0.65);
    ctx.lineTo(cx + ox + s * 0.3, cy);
    ctx.lineTo(cx + ox - s * 0.4, cy + s * 0.65);
    ctx.stroke();
  }
}

export class HudCanvas {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private dpr = 1;
  private width = 1280;
  private height = 720;

  // Micro-animation state (1:1 with desktop HudState)
  private prevScore = 0;
  private scorePopTimer = 0;
  private scorePips: ScorePip[] = Array.from({ length: 12 }, () => ({ delta: 0, age: 0, jitterX: 0, active: false }));
  private nextScorePip = 0;
  private flyingPops: FlyingScorePop[] = Array.from({ length: 14 }, () => ({
    worldPos: { x: 480, y: 270 },
    points: 0,
    label: "",
    group: PickupGroup.Treasure,
    age: 0,
    duration: 0.72,
    active: false,
  }));
  private nextFlyingPop = 0;

  private prevTotalHearts = 1;
  private brokenHeartSlot = 0;
  private heartGainTimer = 0;
  private heartBreakTimer = 0;

  private prevStreak = 0;
  private streakHitTimer = 0;
  private streakBreakTimer = 0;
  private overdriveBlend = 0;

  private activeCallout: HudCallout = { kind: CalloutKind.None, title: "", sub: "", age: 0, duration: 1 };
  private pendingCallout: HudCallout = { kind: CalloutKind.None, title: "", sub: "", age: 0, duration: 1 };

  private prevCooldowns = [0, 0, 0, 0];
  private slotReadyFlash = [0, 0, 0, 0];

  private prevDistanceKm = 0;
  private moveActivitySmoothed = 0;
  private fpsSmoothed = 60;
  private timeNow = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Failed to acquire 2D canvas context for HUD");
    this.ctx = ctx;
    this.resize();
  }

  resize(): void {
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.width = Math.max(1, window.innerWidth);
    this.height = Math.max(1, window.innerHeight);
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;
  }

  resetRun(): void {
    this.prevScore = 0;
    this.scorePopTimer = 0;
    for (const pip of this.scorePips) pip.active = false;
    this.nextScorePip = 0;
    for (const fp of this.flyingPops) fp.active = false;
    this.nextFlyingPop = 0;
    this.prevTotalHearts = 1;
    this.brokenHeartSlot = 0;
    this.heartGainTimer = 0;
    this.heartBreakTimer = 0;
    this.prevStreak = 0;
    this.streakHitTimer = 0;
    this.streakBreakTimer = 0;
    this.overdriveBlend = 0;
    this.activeCallout = { kind: CalloutKind.None, title: "", sub: "", age: 0, duration: 1 };
    this.pendingCallout = { kind: CalloutKind.None, title: "", sub: "", age: 0, duration: 1 };
    this.prevCooldowns = [0, 0, 0, 0];
    this.slotReadyFlash = [0, 0, 0, 0];
    this.prevDistanceKm = 0;
    this.moveActivitySmoothed = 0;
  }

  private queueCallout(kind: CalloutKind, title: string, sub: string, duration: number): void {
    const next: HudCallout = { kind, title, sub, age: 0, duration };
    if (this.activeCallout.kind === CalloutKind.None) {
      this.activeCallout = next;
      return;
    }
    if (kind >= this.activeCallout.kind) {
      if (this.activeCallout.duration - this.activeCallout.age > 0.16) {
        this.activeCallout.duration = this.activeCallout.age + 0.16;
      }
      this.pendingCallout = next;
    } else if (this.pendingCallout.kind === CalloutKind.None || kind >= this.pendingCallout.kind) {
      this.pendingCallout = next;
    }
  }

  pushNotice(notice: HudNotice): void {
    switch (notice.kind) {
      case HudNoticeKind.KillScore: {
        let merged = false;
        for (const existing of this.scorePips) {
          if (existing.active && existing.age < 0.09) {
            existing.delta += notice.value;
            existing.age = 0;
            merged = true;
            break;
          }
        }
        if (!merged) {
          const pip = this.scorePips[this.nextScorePip];
          this.nextScorePip = (this.nextScorePip + 1) % this.scorePips.length;
          pip.delta = notice.value;
          pip.age = 0;
          pip.jitterX = ((this.nextScorePip % 3) - 1) * 10;
          pip.active = true;
        }
        this.scorePopTimer = 0.24;
        break;
      }
      case HudNoticeKind.StreakX2Activated:
        this.queueCallout(CalloutKind.Overdrive25, "¡RACHA x25 - PUNTOS x2!", "CADA BAJA OTORGA DOBLE PUNTAJE", 2.35);
        break;
      case HudNoticeKind.StreakBroken:
        this.streakBreakTimer = 0.65;
        if (notice.value >= 10) {
          this.queueCallout(CalloutKind.StreakBroken, `RACHA DE ${notice.value} TERMINADA`, "VUELVE A ENCADENAR Q PARA x2", 1.85);
        }
        break;
      case HudNoticeKind.HeartSpawned:
        this.queueCallout(CalloutKind.HeartSpawned, "¡CORAZÓN EN LA ARENA!", "RECÓGELO PARA GANAR +1 VIDA EXTRA", 2.25);
        break;
      case HudNoticeKind.HeartCollected:
        this.heartGainTimer = 0.7;
        this.queueCallout(CalloutKind.HeartCollected, "+1 CORAZÓN DE VIDA", `VIDAS ACTIVAS: ${notice.value}`, 1.95);
        break;
      case HudNoticeKind.ReviveTriggered:
        this.brokenHeartSlot = clamp(notice.value, 0, 4);
        this.heartBreakTimer = 0.65;
        this.queueCallout(CalloutKind.HeartRevive, "¡SEGUNDA OPORTUNIDAD!", "CORAZÓN CONSUMIDO · INVULNERABLE", 2.25);
        break;
      case HudNoticeKind.PickupGrabbed: {
        const grp = notice.group ?? PickupGroup.Treasure;
        const pts = Math.max(0, notice.value);
        if (pts > 0) {
          const fp = this.flyingPops[this.nextFlyingPop];
          this.nextFlyingPop = (this.nextFlyingPop + 1) % this.flyingPops.length;
          fp.worldPos = { x: notice.worldPos.x, y: notice.worldPos.y };
          fp.points = pts;
          fp.label = notice.title || "";
          fp.group = grp;
          fp.age = 0;
          fp.duration = notice.isMajorBurst ? 0.88 : 0.68;
          fp.active = true;
          this.scorePopTimer = 0.28;
        }
        if (notice.isMajorBurst && notice.title) {
          const cKind =
            grp === PickupGroup.Treasure
              ? CalloutKind.PickupTreasure
              : grp === PickupGroup.Attack
                ? CalloutKind.PickupAttack
                : grp === PickupGroup.Control
                  ? CalloutKind.PickupControl
                  : CalloutKind.PickupTempo;
          this.queueCallout(cKind, notice.title.toUpperCase(), (notice.detail || "").toUpperCase(), 2.05);
        }
        break;
      }
      case HudNoticeKind.BossSpawned:
      case HudNoticeKind.BossPhase2:
        this.queueCallout(
          CalloutKind.BossAlert,
          (notice.title || "¡JEFE EN LA ARENA!").toUpperCase(),
          (notice.detail || "").toUpperCase(),
          2.75
        );
        break;
      case HudNoticeKind.BossExecuteReady:
        this.queueCallout(
          CalloutKind.BossExecute,
          (notice.title || "¡300 HP · CASTIGO [F]!").toUpperCase(),
          (notice.detail || "").toUpperCase(),
          2.9
        );
        break;
      case HudNoticeKind.BossDefeated: {
        if (notice.value > 0) {
          const fp = this.flyingPops[this.nextFlyingPop];
          this.nextFlyingPop = (this.nextFlyingPop + 1) % this.flyingPops.length;
          fp.worldPos = { x: notice.worldPos.x, y: notice.worldPos.y };
          fp.points = notice.value;
          fp.label = "JEFE";
          fp.group = PickupGroup.Treasure;
          fp.age = 0;
          fp.duration = 1.05;
          fp.active = true;
          this.scorePopTimer = 0.3;
        }
        this.queueCallout(
          CalloutKind.BossVictory,
          (notice.title || "¡CASTIGO LETAL · JEFE DERROTADO!").toUpperCase(),
          (notice.detail || "").toUpperCase(),
          3.1
        );
        break;
      }
      case HudNoticeKind.BossSafeRevive:
        this.brokenHeartSlot = clamp(notice.value, 0, 4);
        this.heartBreakTimer = 0.65;
        this.queueCallout(
          CalloutKind.HeartRevive,
          (notice.title || "¡ZONA SEGURA · CORAZÓN USADO!").toUpperCase(),
          (notice.detail || "INVULNERABILIDAD PARPADEANTE 1.5s").toUpperCase(),
          2.1
        );
        break;
      case HudNoticeKind.CastigoFeedback:
        this.queueCallout(
          CalloutKind.CastigoHint,
          (notice.title || "CASTIGO [F]").toUpperCase(),
          (notice.detail || "").toUpperCase(),
          1.45
        );
        break;
    }
  }

  render(
    world: ArenaWorld,
    engine: WebGLEngine,
    settings: UserSettings,
    activeAlias: string,
    showHud: boolean,
    menuOpen: boolean,
    dt: number
  ): void {
    const uiDt = clamp(dt, 0.0005, 0.05);
    this.timeNow += uiDt;
    const instFps = 1 / Math.max(0.001, dt);
    this.fpsSmoothed += (instFps - this.fpsSmoothed) * Math.min(1, uiDt * 6);

    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);

    if (!showHud) return;

    const p = world.player;
    const cfg = world.config;

    // Tick HUD micro-animations
    if (world.survivalTime < 0.04 && this.prevScore > 0) this.resetRun();
    if (world.score > this.prevScore) this.scorePopTimer = 0.24;
    this.prevScore = world.score;
    this.scorePopTimer = Math.max(0, this.scorePopTimer - uiDt);

    for (const pip of this.scorePips) {
      if (!pip.active) continue;
      pip.age += uiDt;
      if (pip.age >= 0.65) pip.active = false;
    }
    for (const fp of this.flyingPops) {
      if (!fp.active) continue;
      fp.age += uiDt;
      if (fp.age >= fp.duration) {
        fp.active = false;
        this.scorePopTimer = Math.max(this.scorePopTimer, 0.22);
      }
    }

    const curHearts = world.totalHearts;
    if (curHearts > this.prevTotalHearts && this.heartGainTimer <= 0) this.heartGainTimer = 0.7;
    else if (curHearts < this.prevTotalHearts && world.isAlive && this.heartBreakTimer <= 0) {
      this.brokenHeartSlot = clamp(curHearts, 0, 4);
      this.heartBreakTimer = 0.65;
    }
    this.prevTotalHearts = curHearts;
    this.heartGainTimer = Math.max(0, this.heartGainTimer - uiDt);
    this.heartBreakTimer = Math.max(0, this.heartBreakTimer - uiDt);

    if (world.skillshotStreak > this.prevStreak) this.streakHitTimer = 0.22;
    this.prevStreak = world.skillshotStreak;
    this.streakHitTimer = Math.max(0, this.streakHitTimer - uiDt);
    this.streakBreakTimer = Math.max(0, this.streakBreakTimer - uiDt);

    const targetOv = world.isDoubleScoreActive ? 1 : 0;
    this.overdriveBlend += (targetOv - this.overdriveBlend) * Math.min(1, uiDt * 8.5);

    if (this.activeCallout.kind !== CalloutKind.None) {
      this.activeCallout.age += uiDt;
      if (this.activeCallout.age >= this.activeCallout.duration) {
        if (this.pendingCallout.kind !== CalloutKind.None) {
          this.activeCallout = this.pendingCallout;
          this.pendingCallout = { kind: CalloutKind.None, title: "", sub: "", age: 0, duration: 1 };
        } else {
          this.activeCallout = { kind: CalloutKind.None, title: "", sub: "", age: 0, duration: 1 };
        }
      }
    }

    const curCds = [p.qCooldownLeft, p.eCooldownLeft, p.fCooldownLeft, p.rCooldownLeft];
    for (let i = 0; i < 4; ++i) {
      if (this.prevCooldowns[i] > 0.01 && curCds[i] <= 0.001) this.slotReadyFlash[i] = 0.35;
      this.prevCooldowns[i] = curCds[i];
      this.slotReadyFlash[i] = Math.max(0, this.slotReadyFlash[i] - uiDt);
    }

    const curKm = world.distanceKm;
    const deltaKm = Math.max(0, curKm - this.prevDistanceKm);
    this.prevDistanceKm = curKm;
    const maxKmPerSec = cfg.playerSpeed / Math.max(1, cfg.unitsPerKm);
    const instAct = clamp((deltaKm / uiDt) / Math.max(0.001, maxKmPerSec), 0, 1);
    this.moveActivitySmoothed += (instAct - this.moveActivitySmoothed) * Math.min(1, uiDt * 9);

    const vr = engine.viewportRect;
    const cx = vr.x + vr.width * 0.5;
    const leftEdge = vr.x;
    const rightEdge = vr.x + vr.width;
    const topEdge = vr.y;
    const botEdge = vr.y + vr.height;
    const isX2 = world.isDoubleScoreActive;
    const ov = this.overdriveBlend;
    const tNow = this.timeNow;

    // ========================================================================
    // 1A. Top-Left Floating Ruby Hearts + Next 100-Kill Crystal Gauge
    // ========================================================================
    {
      const totalHearts = Math.max(0, world.totalHearts);
      const visHearts = clamp(totalHearts, 1, 5);
      const overflow = Math.max(0, totalHearts - 5);
      const heartPitch = 28;
      const heartsBlockW = visHearts * heartPitch + (overflow > 0 ? 30 : 0);
      const hX0 = leftEdge + 20;
      const hCy = topEdge + 58;

      drawSoftBackdrop(ctx, hX0 + (heartsBlockW + 96) * 0.45, hCy, (heartsBlockW + 124) * 0.55, 24, 0.38);

      const hbPeriod = totalHearts <= 1 && world.isAlive ? 0.85 : 1.4;
      const hbPhase = tNow % hbPeriod;
      const beat =
        1 +
        0.085 * Math.exp(-Math.pow((hbPhase - 0.12) / 0.055, 2)) +
        0.055 * Math.exp(-Math.pow((hbPhase - 0.29) / 0.065, 2));

      for (let i = 0; i < visHearts; ++i) {
        const hx = hX0 + 12 + i * heartPitch;
        if (totalHearts === 0) {
          drawRubyHeart(ctx, hx, hCy, 11.4, 1, 0.55, true);
          continue;
        }
        let hScale = i === 0 ? beat : 1;
        if (this.heartGainTimer > 0.01 && i === visHearts - 1) {
          const prog = 1 - clamp(this.heartGainTimer / 0.7, 0, 1);
          hScale = prog < 0.35 ? 0.25 + 1.13 * easeOutCubic(prog / 0.35) : 1.38 - 0.38 * easeOutCubic((prog - 0.35) / 0.65);
          ctx.save();
          ctx.globalAlpha = (1 - prog) * 0.92;
          ctx.strokeStyle = kGoldBright;
          ctx.lineWidth = 2.2 * (1 - prog) + 0.5;
          ctx.beginPath();
          ctx.arc(hx, hCy, 11 + prog * 28, 0, Math.PI * 2);
          ctx.stroke();
          for (let sp = 0; sp < 6; ++sp) {
            const ang = sp * 1.0472 + 0.26;
            const dist = 10 + prog * 24;
            const sr = 3.2 * (1 - prog);
            drawDiamond(ctx, hx + Math.cos(ang) * dist, hCy + Math.sin(ang) * dist, sr, sr, sp & 1 ? kRubyBright : kGoldBright);
          }
          ctx.restore();
        }
        ctx.fillStyle = "rgba(4, 6, 12, 0.45)";
        ctx.beginPath();
        ctx.arc(hx + 1.5, hCy + 3, 11.5 * hScale, 0, Math.PI * 2);
        ctx.fill();
        drawRubyHeart(ctx, hx, hCy, 11.8, hScale, 1, false);
      }

      if (this.heartBreakTimer > 0.01) {
        const prog = 1 - clamp(this.heartBreakTimer / 0.65, 0, 1);
        const bx = hX0 + 12 + this.brokenHeartSlot * heartPitch;
        if (prog < 0.16) {
          ctx.fillStyle = "rgba(255, 235, 242, 0.85)";
          ctx.beginPath();
          ctx.arc(bx, hCy, 16 * (1 - prog / 0.16), 0, Math.PI * 2);
          ctx.fill();
        }
        const dirs = [[-18, -14], [16, -12], [-12, 10], [15, 8]];
        ctx.save();
        ctx.globalAlpha = 1 - prog;
        for (let s = 0; s < 4; ++s) {
          const sx = bx + dirs[s][0] * prog;
          const sy = hCy + dirs[s][1] * prog + 38 * prog * prog;
          const sz = 4.6 * (1 - prog * 0.6);
          drawDiamond(ctx, sx, sy, sz, sz * 0.8, s & 1 ? kRubyBright : kRubyCore);
        }
        ctx.restore();
      }

      if (overflow > 0) {
        drawOutlinedText(ctx, `+${overflow}`, hX0 + 6 + visHearts * heartPitch, hCy - 8.5, `700 15px ${FONT_TITLE}`, kGoldBright);
      }

      // Next-100-Kills mini crystal heart + slim frameless progress bar (includes Gold Orb Heart progress!)
      const gX = hX0 + heartsBlockW + 10;
      const interval = Math.max(1, cfg.heartKillsInterval);
      const modKills = world.heartProgressMod;
      const heartFrac = world.heartPickup.active ? 1 : modKills / interval;
      const miniX = gX + 8;
      const miniPulse = world.heartPickup.active ? 1 + 0.15 * Math.sin(tNow * 10) : 1;
      drawRubyHeart(ctx, miniX, hCy, 7.2, miniPulse, 0.88, true);
      if (heartFrac > 0.01) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(miniX - 10, hCy + 8 - 16 * heartFrac, 20, 18);
        ctx.clip();
        drawRubyHeart(ctx, miniX, hCy, 7.2, miniPulse, 1, false);
        ctx.restore();
      }

      const tx = gX + 21;
      const barW = 68;
      if (world.heartPickup.active) {
        const pulseCol = Math.sin(tNow * 11) > 0 ? kGoldBright : kRubyBright;
        drawOutlinedText(ctx, "¡EN ARENA!", tx, hCy - 13, `700 12px ${FONT_UI}`, pulseCol);
        ctx.fillStyle = "rgba(4, 8, 14, 0.70)";
        ctx.fillRect(tx - 1, hCy + 3, barW + 2, 6.5);
        const grad = ctx.createLinearGradient(tx, 0, tx + barW, 0);
        grad.addColorStop(0, kRubyCore);
        grad.addColorStop(1, kGoldBright);
        ctx.fillStyle = grad;
        ctx.fillRect(tx, hCy + 4, barW, 4.5);
      } else {
        const numTxt = String(modKills);
        ctx.font = `700 12.5px ${FONT_UI}`;
        const nw = ctx.measureText(numTxt).width;
        drawOutlinedText(ctx, numTxt, tx, hCy - 13, `700 12.5px ${FONT_UI}`, kTextIvory);
        drawOutlinedText(ctx, `/${interval}`, tx + nw + 1, hCy - 12, `600 11.5px ${FONT_UI}`, kTextSlate);
        ctx.fillStyle = "rgba(6, 12, 20, 0.65)";
        ctx.fillRect(tx, hCy + 4.5, barW, 4);
        const fw = barW * heartFrac;
        if (fw > 1) {
          const grad = ctx.createLinearGradient(tx, 0, tx + fw, 0);
          grad.addColorStop(0, kRubyDeep);
          grad.addColorStop(1, kRubyBright);
          ctx.fillStyle = grad;
          ctx.fillRect(tx, hCy + 4.5, fw, 4);
          ctx.fillStyle = kGoldBright;
          ctx.fillRect(tx + fw - 1.5, hCy + 4.5, 1.5, 4);
        }
      }

      if (!world.isBossActive && totalHearts < cfg.bossTriggerHearts) {
        drawOutlinedText(
          ctx,
          `JEFE EN ${totalHearts}/${cfg.bossTriggerHearts} CORAZONES`,
          hX0,
          hCy + 16,
          `700 10.5px ${FONT_UI}`,
          "rgba(236, 202, 128, 0.85)"
        );
      }
    }

    // ========================================================================
    // 1B. Top-Center Floating Score + Integrated Frameless Q Streak Bar
    // ========================================================================
    {
      drawSoftBackdrop(ctx, cx, topEdge + 54, 215, 52, 0.42);

      const scoreStr = String(world.score);
      const popT = clamp(this.scorePopTimer / 0.24, 0, 1);
      const scorePx = 42 * (1 + 0.18 * easeOutCubic(popT));
      const scoreFont = `900 ${scorePx.toFixed(1)}px ${FONT_TITLE}`;

      if (ov > 0.05) {
        const pulse = 0.72 + 0.28 * Math.sin(tNow * 6.5);
        ctx.fillStyle = `rgba(255, 138, 36, ${(0.16 * ov * pulse).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(cx, topEdge + 31, 36, 0, Math.PI * 2);
        ctx.fill();
      }
      drawOutlinedText(ctx, scoreStr, cx, topEdge + 8 + (42 - scorePx) * 0.4, scoreFont, isX2 ? "#fff0ae" : kTextIvory, "center");

      ctx.font = scoreFont;
      const scoreW = ctx.measureText(scoreStr).width;

      for (const pip of this.scorePips) {
        if (!pip.active) continue;
        const pr = clamp(pip.age / 0.65, 0, 1);
        const alpha = pr < 0.45 ? 1 : 1 - (pr - 0.45) / 0.55;
        const dbl = pip.delta >= 2;
        const px = cx + scoreW * 0.5 + 14 + pip.jitterX;
        const py = topEdge + 22 - 24 * pr;
        drawOutlinedText(
          ctx,
          `+${pip.delta}`,
          px,
          py,
          dbl ? `700 18px ${FONT_TITLE}` : `700 15px ${FONT_UI}`,
          dbl ? kSolarGold : "#b8f2ff",
          "left",
          alpha
        );
        if (dbl) {
          ctx.save();
          ctx.globalAlpha = alpha;
          drawDiamond(ctx, px - 6, py + 9, 2.8, 2.8, kGoldBright);
          ctx.restore();
        }
      }

      // Meta strip under score digits
      const aliasStr = activeAlias || "Jugador";
      const modeStr = ` · ${gameModeLabel(world.gameMode).toUpperCase()}`;
      const midStr = ` · ${formatDuration(world.survivalTime)} · `;
      const diffStr = difficultyLabel(world.difficulty);
      const bestStr = world.bestScore > 0 ? ` · MEJOR ${world.bestScore}` : "";
      const metaFont = `700 12.5px ${FONT_UI}`;
      ctx.font = metaFont;
      const w1 = ctx.measureText(aliasStr).width;
      const wMode = ctx.measureText(modeStr).width;
      const w2 = ctx.measureText(midStr).width;
      const w3 = ctx.measureText(diffStr).width;
      const w4 = ctx.measureText(bestStr).width;
      let mx = cx - (w1 + wMode + w2 + w3 + w4) * 0.5;
      const my = topEdge + 53;
      drawOutlinedText(ctx, aliasStr, mx, my, metaFont, kGoldBright); mx += w1;
      drawOutlinedText(ctx, modeStr, mx, my, metaFont, world.gameMode === GameMode.ElectroCoop ? kTealBright : "#e2c87a"); mx += wMode;
      drawOutlinedText(ctx, midStr, mx, my, metaFont, kTextIvory); mx += w2;
      drawOutlinedText(ctx, diffStr, mx, my, metaFont, diffColor(world.difficulty)); mx += w3;
      if (bestStr) drawOutlinedText(ctx, bestStr, mx, my, metaFont, kGoldAntique);

      // Frameless Q Streak Meter
      const streak = world.skillshotStreak;
      const thresh = Math.max(1, cfg.skillshotStreakThreshold);
      const barW = 286 + 18 * ov;
      const shakeDx = this.streakBreakTimer > 0.001 ? Math.sin(this.streakBreakTimer * 52) * 6 * (this.streakBreakTimer / 0.65) : 0;
      const sLeft = cx - barW * 0.5 + shakeDx;
      const sRight = sLeft + barW;
      const sCy = topEdge + 79;
      const breakFrac = clamp(this.streakBreakTimer / 0.65, 0, 1);

      const hitPop = 1 + 0.14 * easeOutCubic(clamp(this.streakHitTimer / 0.22, 0, 1));
      drawDiamond(ctx, sLeft + 8, sCy, 5.2 * hitPop, 5.2 * hitPop, "rgba(6, 10, 16, 0.84)");
      drawDiamond(ctx, sLeft + 8, sCy, 4.2 * hitPop, 4.2 * hitPop, isX2 ? kSolarGold : kAmberFire);
      drawDiamond(ctx, sLeft + 8, sCy, 1.8, 1.8, kTextIvory);

      if (isX2) {
        drawOutlinedText(ctx, `Q ${streak}`, sLeft + 18, sCy - 8, `700 ${(14.5 * hitPop).toFixed(1)}px ${FONT_TITLE}`, kSolarGold);
      } else {
        const nTxt = `Q ${streak}`;
        ctx.font = `700 13px ${FONT_UI}`;
        const nw = ctx.measureText(nTxt).width;
        drawOutlinedText(ctx, nTxt, sLeft + 18, sCy - 7.5, `700 13px ${FONT_UI}`, kTextIvory);
        drawOutlinedText(ctx, `/${thresh}`, sLeft + 18 + nw + 1, sCy - 6.5, `600 11.5px ${FONT_UI}`, kTextSlate);
      }

      const trackX = sLeft + 74;
      const trackW = barW - 122;
      const trackH = 7.5 + 2 * ov;
      const trackY = sCy - trackH * 0.5;

      if (breakFrac > 0.05) {
        ctx.fillStyle = `rgba(130, 24, 34, ${(0.82 * breakFrac).toFixed(3)})`;
        ctx.fillRect(trackX, trackY, trackW, trackH);
        drawOutlinedText(ctx, "RACHA ROTA", trackX + trackW * 0.5, sCy - 7, `700 12.5px ${FONT_UI}`, "#ffa8b0", "center", Math.min(1, breakFrac * 1.6));
      } else if (isX2) {
        ctx.fillStyle = "rgba(4, 8, 14, 0.72)";
        ctx.fillRect(trackX - 1.5, trackY - 1.5, trackW + 3, trackH + 3);
        const grad = ctx.createLinearGradient(trackX, 0, trackX + trackW, 0);
        grad.addColorStop(0, "#ff7818");
        grad.addColorStop(1, kSolarGold);
        ctx.fillStyle = grad;
        ctx.fillRect(trackX, trackY, trackW, trackH);

        // Moving golden sheen
        const sweepU = ((tNow * 0.9) % 1.4) - 0.2;
        const sx0 = trackX + sweepU * trackW;
        ctx.save();
        ctx.beginPath();
        ctx.rect(trackX, trackY, trackW, trackH);
        ctx.clip();
        ctx.fillStyle = "rgba(255, 252, 220, 0.72)";
        ctx.beginPath();
        ctx.moveTo(sx0 - 10, trackY + trackH);
        ctx.lineTo(sx0 + 6, trackY + trackH);
        ctx.lineTo(sx0 + 18, trackY);
        ctx.lineTo(sx0 + 2, trackY);
        ctx.closePath();
        ctx.fill();
        ctx.restore();

        for (let e = 0; e < 5; ++e) {
          const ep = (tNow * 1.3 + e * 0.21) % 1;
          const ex = trackX + trackW * (0.12 + 0.19 * e) + Math.sin(ep * 6 + e) * 3;
          const ey = trackY - 2 - ep * 12;
          const er = 2.6 * (1 - ep);
          ctx.save();
          ctx.globalAlpha = 1 - ep;
          drawDiamond(ctx, ex, ey, er, er * 1.2, e & 1 ? kGoldBright : kAmberFire);
          ctx.restore();
        }
      } else {
        const segGap = 4;
        const segW = (trackW - segGap * 4) / 5;
        const perSeg = thresh / 5;
        for (let seg = 0; seg < 5; ++seg) {
          const sx = trackX + seg * (segW + segGap);
          ctx.fillStyle = "rgba(5, 10, 16, 0.62)";
          ctx.fillRect(sx - 1, trackY - 1, segW + 2, trackH + 2);
          const fill = clamp((streak - seg * perSeg) / perSeg, 0, 1);
          if (fill > 0.001) {
            const grad = ctx.createLinearGradient(sx, 0, sx + segW, 0);
            if (seg < 2) { grad.addColorStop(0, "#26b8cc"); grad.addColorStop(1, "#48e4ee"); }
            else if (seg < 4) { grad.addColorStop(0, "#3cc8c4"); grad.addColorStop(1, "#ffb038"); }
            else { grad.addColorStop(0, kAmberFire); grad.addColorStop(1, "#ffe066"); }
            ctx.fillStyle = grad;
            const fw = segW * fill;
            ctx.fillRect(sx, trackY, fw, trackH);
            if (fill < 0.999) {
              ctx.fillStyle = kGoldBright;
              ctx.fillRect(sx + fw - 1.5, trackY, 1.5, trackH);
            }
          }
        }
      }

      if (isX2) {
        const pulse = 0.5 + 0.5 * Math.sin(tNow * 14);
        const xCx = sRight - 18;
        ctx.fillStyle = `rgba(255, 138, 36, ${(0.30 + 0.22 * pulse).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(xCx, sCy, 15 + 2.5 * pulse, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = kSolarGold;
        ctx.beginPath();
        ctx.arc(xCx, sCy, 12, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = kGoldBright;
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.font = `900 13.5px ${FONT_TITLE}`;
        ctx.fillStyle = "#120a04";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("x2", xCx, sCy + 0.5);
      } else {
        drawOutlinedText(ctx, "1x", sRight - 28, sCy - 7, `700 13px ${FONT_UI}`, kTextSlate);
      }
    }

    // ========================================================================
    // 1B2. Epic Boss Health Bar + 300 HP Castigo Execute Threshold & World Tag!
    // ========================================================================
    if (world.isBossActive) {
      const b = world.boss;
      const isElecBoss = b.kind === BossKind.VoltMechaRooster;
      const execRdy = b.executeReady && b.hp > 0.5;
      const inCastigoRange = world.isPlayerInCastigoRange();
      const hpFrac = clamp(b.hp / Math.max(1, b.maxHp), 0, 1);
      const dispFrac = clamp(b.displayHp / Math.max(1, b.maxHp), 0, 1);
      const execFrac = clamp(cfg.castigoExecuteHp / Math.max(1, b.maxHp), 0.05, 0.5);

      const bw = clamp(vr.width * 0.40, 340, 500);
      const bh = 18;
      const bx = cx - bw * 0.5;
      const by = topEdge + 112;

      drawSoftBackdrop(ctx, cx, by + 8, bw * 0.62, 34, 0.56);

      const bossHdr = `${bossName(b.kind)} · ${bossSubtitle(b.kind)}`;
      const nameCol = execRdy
        ? Math.sin(tNow * 14) > 0
          ? kTextIvory
          : kSolarGold
        : isElecBoss
          ? kTealBright
          : kGoldBright;
      drawOutlinedText(ctx, bossHdr, cx, by - 20, `900 14.5px ${FONT_TITLE}`, nameCol, "center");

      // Bar frame
      ctx.fillStyle = "rgba(8, 12, 20, 0.90)";
      ctx.fillRect(bx - 2, by - 2, bw + 4, bh + 4);
      ctx.strokeStyle = execRdy ? (inCastigoRange ? kGoldBright : kAmberFire) : isElecBoss ? kTealArcane : kRubyBright;
      ctx.lineWidth = execRdy ? 2.0 : 1.4;
      ctx.strokeRect(bx - 2, by - 2, bw + 4, bh + 4);

      // Trailing catchup damage bar
      if (dispFrac > hpFrac + 0.002) {
        ctx.fillStyle = "rgba(255, 238, 196, 0.78)";
        ctx.fillRect(bx, by, bw * dispFrac, bh);
      }

      // Primary HP fill
      if (hpFrac > 0.001) {
        const grad = ctx.createLinearGradient(bx, 0, bx + bw, 0);
        if (execRdy) {
          grad.addColorStop(0, Math.sin(tNow * 16) > 0 ? kSolarGold : kAmberFire);
          grad.addColorStop(1, kGoldBright);
        } else if (isElecBoss) {
          grad.addColorStop(0, "#1294e6");
          grad.addColorStop(1, "#48eeff");
        } else {
          grad.addColorStop(0, "#b2162a");
          grad.addColorStop(1, "#ff7622");
        }
        ctx.fillStyle = grad;
        ctx.fillRect(bx, by, bw * hpFrac, bh);
      }

      // 300 HP Castigo Execute threshold notch
      const notchX = bx + bw * execFrac;
      if (!execRdy && hpFrac > execFrac) {
        ctx.fillStyle = "rgba(255, 214, 68, 0.22)";
        ctx.fillRect(bx, by, notchX - bx, bh);
      }
      ctx.strokeStyle = kGoldBright;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(notchX, by - 3);
      ctx.lineTo(notchX, by + bh + 3);
      ctx.stroke();
      drawDiamond(ctx, notchX, by - 3, 3.6, 3.6, kSolarGold);

      const hpTxt = execRdy
        ? `${Math.ceil(b.hp)} / ${Math.round(b.maxHp)}  [CASTIGO]`
        : `${Math.ceil(b.hp)} / ${Math.round(b.maxHp)}`;
      drawOutlinedText(ctx, hpTxt, cx, by + 2.5, `700 12px ${FONT_UI}`, kTextIvory, "center");

      const fKey = keyCodeLabel(settings.keys.castF);
      if (execRdy) {
        const execMsg = inCastigoRange
          ? `¡EN RANGO! PULSA [${fKey}] CASTIGO (300 DAÑO VERDADERO)`
          : `300 HP · ACÉRCATE AL CÍRCULO Y PULSA [${fKey}] CASTIGO`;
        const emCol = inCastigoRange ? (Math.sin(tNow * 18) > 0 ? kTextIvory : kGoldBright) : kAmberFire;
        drawOutlinedText(ctx, execMsg, cx, by + bh + 5, `900 12.5px ${FONT_TITLE}`, emCol, "center");

        if (!menuOpen) {
          const bTop = engine.arenaToScreen(b.pos, 92);
          const bob = Math.sin(tNow * 11) * 4.5;
          const safeY = Math.max(bTop.y, by + bh + 46);
          const wTag = inCastigoRange ? `CASTIGO [${fKey}]!` : `300 HP · [${fKey}]`;
          drawSoftBackdrop(ctx, bTop.x, safeY - 6 + bob, 76, 12, 0.56);
          drawOutlinedText(ctx, wTag, bTop.x, safeY - 14 + bob, `900 13.5px ${FONT_TITLE}`, emCol, "center");
        }
      } else {
        drawOutlinedText(ctx, "300", notchX, by + bh + 3, `700 10.5px ${FONT_UI}`, kGoldAntique, "center");
      }
    }

    // ========================================================================
    // 1C. Floating Game Callout
    // ========================================================================
    if (this.activeCallout.kind !== CalloutKind.None && !menuOpen) {
      const co = this.activeCallout;
      const dur = Math.max(0.45, co.duration);
      const t = co.age;
      let alpha = 1;
      let yOff = 0;
      let wingFrac = 1;
      let titleScale = 1;
      if (t < 0.24) {
        const ep = easeOutCubic(t / 0.24);
        alpha = ep; yOff = (1 - ep) * 16; wingFrac = ep; titleScale = 0.9 + 0.1 * ep;
      } else if (t > dur - 0.4) {
        const qp = easeInQuad((t - (dur - 0.4)) / 0.4);
        alpha = 1 - qp; yOff = -10 * qp;
      }

      let titleCol = kSolarGold;
      let subCol = "#ffe0a8";
      let ruleCol = kGoldAntique;
      let flankHearts = false;
      if (co.kind === CalloutKind.HeartSpawned) { titleCol = kRubyBright; subCol = "#ffcedc"; ruleCol = kRubyCore; flankHearts = true; }
      else if (co.kind === CalloutKind.HeartCollected) { titleCol = kGoldBright; subCol = "#ffb2c8"; ruleCol = kGoldAntique; flankHearts = true; }
      else if (co.kind === CalloutKind.HeartRevive) { titleCol = kTealBright; subCol = "#ffecaa"; ruleCol = kTealArcane; }
      else if (co.kind === CalloutKind.StreakBroken) { titleCol = "#ff929a"; subCol = "#d2c2c8"; ruleCol = kAshBreak; }
      else if (co.kind === CalloutKind.PickupTreasure) { const pCol = pickupGroupHex(PickupGroup.Treasure); titleCol = pCol.title; subCol = pCol.sub; ruleCol = pCol.rule; }
      else if (co.kind === CalloutKind.PickupAttack)   { const pCol = pickupGroupHex(PickupGroup.Attack);   titleCol = pCol.title; subCol = pCol.sub; ruleCol = pCol.rule; }
      else if (co.kind === CalloutKind.PickupControl)  { const pCol = pickupGroupHex(PickupGroup.Control);  titleCol = pCol.title; subCol = pCol.sub; ruleCol = pCol.rule; }
      else if (co.kind === CalloutKind.PickupTempo)    { const pCol = pickupGroupHex(PickupGroup.Tempo);    titleCol = pCol.title; subCol = pCol.sub; ruleCol = pCol.rule; }
      else if (co.kind === CalloutKind.CastigoHint)    { titleCol = kAmberFire; subCol = kGoldBright; ruleCol = kAmberFire; }
      else if (co.kind === CalloutKind.BossAlert)      { titleCol = world.isElectroCoop ? kTealBright : kRubyBright; subCol = kGoldBright; ruleCol = titleCol; }
      else if (co.kind === CalloutKind.BossExecute || co.kind === CalloutKind.BossVictory) { titleCol = kSolarGold; subCol = kTextIvory; ruleCol = kGoldBright; }

      const tFont = `900 ${(21 * titleScale).toFixed(1)}px ${FONT_TITLE}`;
      const sFont = `700 12.5px ${FONT_UI}`;
      ctx.font = tFont;
      const tw = ctx.measureText(co.title).width;
      ctx.font = sFont;
      const sw = ctx.measureText(co.sub).width;
      const halfW = clamp(Math.max(tw, sw) * 0.5 + 56, 165, 305);
      const topY = topEdge + (world.isBossActive ? 162 : 105) + yOff;

      drawSoftBackdrop(ctx, cx, topY + 22, halfW * 1.05, 28, 0.44 * alpha);
      drawFiligreeRule(ctx, cx, topY + 45, halfW * 0.62 * wingFrac, ruleCol, alpha * 0.78);

      const ox = tw * 0.5 + 16;
      if (flankHearts) {
        drawRubyHeart(ctx, cx - ox, topY + 13, 6.4, 1, alpha);
        drawRubyHeart(ctx, cx + ox, topY + 13, 6.4, 1, alpha);
      } else {
        ctx.save();
        ctx.globalAlpha = alpha;
        drawDiamond(ctx, cx - ox, topY + 13, 4.4, 4.4, ruleCol);
        drawDiamond(ctx, cx + ox, topY + 13, 4.4, 4.4, ruleCol);
        ctx.restore();
      }
      drawOutlinedText(ctx, co.title, cx, topY + 2, tFont, titleCol, "center", alpha);
      drawOutlinedText(ctx, co.sub, cx, topY + 27, sFont, subCol, "center", alpha);
    }

    // ========================================================================
    // 1D. Screen-Space Heart Locator (Ring + Floating Tag + Orbit Compass)
    // ========================================================================
    if (world.heartPickup.active && !menuOpen) {
      const bobPx = Math.sin(tNow * 6.5) * 6;
      const hTop = engine.arenaToScreen(world.heartPickup.pos, 34);
      const hBase = engine.arenaToScreen(world.heartPickup.pos, 6);

      const cyc = (tNow * 1.15) % 1;
      const ringR = 22 + cyc * 32;
      ctx.save();
      ctx.globalAlpha = 1 - cyc;
      ctx.strokeStyle = "#08040c";
      ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(hBase.x, hBase.y, ringR + 1.5, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = "#ff245c";
      ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.arc(hBase.x, hBase.y, ringR, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();

      const tag = "VIDA EXTRA";
      const badgeY = hTop.y - 26 + bobPx;
      drawSoftBackdrop(ctx, hTop.x, badgeY, 64, 14, 0.58);
      drawOutlinedText(ctx, tag, hTop.x, badgeY - 7, `700 13px ${FONT_UI}`, kGoldBright, "center");

      // Pointer chevron
      const tipY = badgeY + 20;
      ctx.fillStyle = "rgba(8, 4, 12, 0.94)";
      ctx.beginPath();
      ctx.moveTo(hTop.x - 10, badgeY + 9); ctx.lineTo(hTop.x + 10, badgeY + 9); ctx.lineTo(hTop.x, tipY + 2.5);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = kRubyCore;
      ctx.beginPath();
      ctx.moveTo(hTop.x - 8, badgeY + 10); ctx.lineTo(hTop.x + 8, badgeY + 10); ctx.lineTo(hTop.x, tipY);
      ctx.closePath(); ctx.fill();

      if (world.isAlive) {
        const pScr = engine.arenaToScreen(p.pos, 12);
        const dx = hBase.x - pScr.x;
        const dy = hBase.y - pScr.y;
        const dist = Math.hypot(dx, dy);
        if (dist > 78) {
          const ux = dx / dist, uy = dy / dist;
          const px = -uy, py = ux;
          const orbit = 46 + Math.sin(tNow * 8) * 4;
          const aTip = [pScr.x + ux * (orbit + 14), pScr.y + uy * (orbit + 14)];
          const aL = [pScr.x + ux * orbit + px * 8.5, pScr.y + uy * orbit + py * 8.5];
          const aR = [pScr.x + ux * orbit - px * 8.5, pScr.y + uy * orbit - py * 8.5];
          ctx.fillStyle = "rgba(10, 4, 14, 0.95)";
          ctx.beginPath();
          ctx.moveTo(aTip[0] + ux * 2.5, aTip[1] + uy * 2.5);
          ctx.lineTo(aL[0] + px * 2 - ux * 1.5, aL[1] + py * 2 - uy * 1.5);
          ctx.lineTo(aR[0] - px * 2 - ux * 1.5, aR[1] - py * 2 - uy * 1.5);
          ctx.closePath(); ctx.fill();
          ctx.fillStyle = kRubyCore;
          ctx.beginPath();
          ctx.moveTo(aTip[0], aTip[1]); ctx.lineTo(aL[0], aL[1]); ctx.lineTo(aR[0], aR[1]);
          ctx.closePath(); ctx.fill();
        }
      }
    }

    // ========================================================================
    // 1D-bis. Tank Armor HP Pips, Edge Spawn Telegraphs, Floor Tags & Flying +PTS!
    // ========================================================================
    if (!menuOpen) {
      const isElec = world.isElectroCoop;

      // Tank 3-segment Armor HP Pips floating cleanly above each Tank
      for (const npc of world.npcs) {
        if (npc.archetype !== NpcArchetype.Tank) continue;
        const head = engine.arenaToScreen(npc.pos, 54);
        const maxPips = Math.max(2, npc.maxHp || 3);
        const curHp = npc.hp;
        const pipW = 9;
        const pipH = 4.5;
        const gap = 2.5;
        const totalW = pipW * maxPips + gap * (maxPips - 1);
        const x0 = head.x - totalW * 0.5;
        const y0 = head.y - 6;

        ctx.save();
        ctx.fillStyle = "rgba(5, 8, 14, 0.86)";
        ctx.strokeStyle = "rgba(235, 182, 66, 0.72)";
        ctx.lineWidth = 1;
        ctx.fillRect(x0 - 2.5, y0 - 2, totalW + 5, pipH + 4);
        ctx.strokeRect(x0 - 2.5, y0 - 2, totalW + 5, pipH + 4);

        const flashOn = npc.hitFlash > 0.02;
        const critPulse = curHp === 1 && Math.sin(tNow * 24) > 0;
        const fillCol = flashOn
          ? "#fffbe6"
          : critPulse
            ? "#ff483e"
            : isElec
              ? "#ffc630"
              : "#ff7624";
        for (let k = 0; k < maxPips; ++k) {
          ctx.fillStyle = k < curHp ? fillCol : "rgba(34, 40, 52, 0.78)";
          ctx.fillRect(x0 + k * (pipW + gap), y0, pipW, pipH);
        }
        ctx.restore();
      }

      // Consistent Edge Spawn Telegraphs (ALWAYS clamped inside visible viewport, never clipped by 2.5D perspective!)
      for (const tg of world.spawnTelegraphs) {
        const prog = clamp(tg.age / Math.max(0.05, tg.duration), 0, 1);
        const isTankTg = tg.archetype === NpcArchetype.Tank;
        const rawSc = engine.arenaToScreen(tg.edgePos, 4);
        const rawTip = engine.arenaToScreen(
          { x: tg.edgePos.x + tg.inwardDir.x * 26, y: tg.edgePos.y + tg.inwardDir.y * 26 },
          4,
        );
        const ux = rawTip.x - rawSc.x;
        const uy = rawTip.y - rawSc.y;
        const ulen = Math.hypot(ux, uy);
        const dx = ulen > 0.01 ? ux / ulen : 0;
        const dy = ulen > 0.01 ? uy / ulen : 1;
        const px = -dy;
        const py = dx;

        const pad = isTankTg ? 36 : 28;
        const scX = clamp(rawSc.x, vr.x + pad, Math.max(vr.x + pad, vr.x + vr.width - pad));
        const scY = clamp(rawSc.y, vr.y + pad, Math.max(vr.y + pad, vr.y + vr.height - pad));

        const urgent = (tg.isRearFlank || isTankTg) && prog > 0.7 ? 0.72 + 0.28 * Math.sin(tNow * 44) : 1;
        const alpha = (0.48 + 0.52 * prog) * urgent;
        const baseCol = isTankTg
          ? "#ffb226"
          : isElec
            ? tg.isRearFlank ? "#38e0ff" : "#6ecef5"
            : tg.isRearFlank ? "#ff4234" : "#ff863e";
        const ringR = isTankTg ? 23 : tg.isRearFlank ? 16.5 : 13.5;
        const shrinkR = ringR * (1.38 - 0.78 * prog);

        ctx.save();
        ctx.globalAlpha = clamp(alpha, 0, 1);
        ctx.fillStyle = "rgba(10, 6, 10, 0.52)";
        ctx.beginPath();
        ctx.arc(scX, scY, ringR, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = baseCol;
        ctx.lineWidth = isTankTg ? 2.4 : tg.isRearFlank ? 1.9 : 1.5;
        ctx.beginPath();
        ctx.arc(scX, scY, ringR, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = "rgba(255, 244, 200, 0.94)";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(scX, scY, shrinkR, 0, Math.PI * 2);
        ctx.stroke();

        if (isTankTg) {
          const dr = ringR * 0.62;
          ctx.strokeStyle = "#ff5c2e";
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.moveTo(scX, scY - dr);
          ctx.lineTo(scX + dr, scY);
          ctx.lineTo(scX, scY + dr);
          ctx.lineTo(scX - dr, scY);
          ctx.closePath();
          ctx.stroke();
        }

        const slide = 5 + 9 * prog;
        const ax = scX + dx * (ringR + slide);
        const ay = scY + dy * (ringR + slide);
        const bx = scX + dx * (ringR + slide - 10);
        const by = scY + dy * (ringR + slide - 10);
        const hw = isTankTg ? 8 : tg.isRearFlank ? 6.4 : 5.4;
        ctx.fillStyle = baseCol;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx + px * hw, by + py * hw);
        ctx.lineTo(bx - px * hw, by - py * hw);
        ctx.closePath();
        ctx.fill();
        ctx.restore();

        if (isTankTg) {
          drawOutlinedText(ctx, "TANQUE", scX, scY - ringR - 15, `800 10.5px ${FONT_UI}`, "#ffd656", "center", alpha);
        } else if (tg.isRearFlank) {
          drawOutlinedText(ctx, "!", scX, scY - 7, `900 13px ${FONT_UI}`, "#fff4d6", "center", alpha);
        }
      }

      for (const pk of world.floorPickups) {
        if (pk.kind === PickupKind.GoldCoins) continue; // Keep 5-coin arcs visually pure without text spam
        const remain = pk.maxLife - pk.age;
        if (remain < 3.0 && Math.sin(tNow * 22) < -0.25) continue;
        const meta = findPickupMeta(pk.kind);
        if (!meta) continue;
        const pal = pickupGroupHex(meta.group);
        const scr = engine.arenaToScreen(pk.pos, 34 + Math.sin(tNow * 3.6 + pk.id * 1.37) * 3.6);
        const tag = meta.shortTag;
        ctx.font = `800 11px ${FONT_UI}`;
        const tw = ctx.measureText(tag).width;
        const pw = tw + 14;
        const ph = 18;
        const px = scr.x - pw * 0.5;
        const py = scr.y - 24;
        ctx.save();
        ctx.fillStyle = pal.pillBg;
        ctx.strokeStyle = pal.rule;
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.roundRect(px, py, pw, ph, 5);
        ctx.fill();
        ctx.stroke();
        drawOutlinedText(ctx, tag, scr.x, py + 3, `800 10.5px ${FONT_UI}`, pal.title, "center");
        ctx.restore();
      }

      // Flying +PTS chips arcing cleanly from grab position up into the score counter!
      for (const fp of this.flyingPops) {
        if (!fp.active) continue;
        const t = clamp(fp.age / Math.max(0.05, fp.duration), 0, 1);
        const pal = pickupGroupHex(fp.group);
        const p0 = engine.arenaToScreen(fp.worldPos, 24);
        const p2x = cx;
        const p2y = topEdge + 30;
        const p1x = (p0.x + p2x) * 0.5 + (p0.x < cx ? -28 : 28);
        const p1y = Math.min(p0.y, p2y) - 42;

        // First 28%: pop up right where picked; remaining 72%: zip smoothly to score digits!
        let x: number;
        let y: number;
        let scale: number;
        let alpha: number;
        if (t < 0.28) {
          const u = easeOutCubic(t / 0.28);
          x = p0.x;
          y = p0.y - 22 * u;
          scale = 0.75 + 0.42 * u;
          alpha = 1;
        } else {
          const u = easeInQuad((t - 0.28) / 0.72);
          const inv = 1 - u;
          x = inv * inv * p0.x + 2 * inv * u * p1x + u * u * p2x;
          y = inv * inv * (p0.y - 22) + 2 * inv * u * p1y + u * u * p2y;
          scale = 1.15 - 0.35 * u;
          alpha = t > 0.84 ? 1 - (t - 0.84) / 0.16 : 1;
        }
        const txt = `+${fp.points} PTS`;
        ctx.save();
        ctx.globalAlpha = clamp(alpha, 0, 1);
        drawSoftBackdrop(ctx, x, y + 6, 42 * scale, 13 * scale, 0.48 * alpha);
        drawOutlinedText(ctx, txt, x, y - 4, `900 ${(16.5 * scale).toFixed(1)}px ${FONT_TITLE}`, pal.title, "center");
        ctx.restore();
      }
    }

    // ========================================================================
    // 1E. Bottom Floating Skill Medallions (Q / E / F / R) + Active Buff Pills + BAJAS & km
    // ========================================================================
    {
      const boxSize = clamp(vr.height * 0.082, 52, 66);
      const gap = 14;
      const slotsW = boxSize * 4 + gap * 3;
      const startX = cx - slotsW * 0.5;
      const slotY = botEdge - boxSize - 22;

      drawSoftBackdrop(ctx, cx, slotY + boxSize * 0.55, slotsW * 0.85, 38, 0.34);

      // Active Objective Buff countdown pills cleanly stacked above skill medallions!
      const ab = world.activeBuffs;
      const pills: { label: string; timer: string; group: PickupGroup }[] = [];
      if (ab.bounceQTimer > 0.05) pills.push({ label: "Q REBOTE", timer: `${ab.bounceQTimer.toFixed(1)}s`, group: PickupGroup.Attack });
      if (ab.rapidQTimer > 0.05) pills.push({ label: "FRENESÍ Q", timer: `${ab.rapidQTimer.toFixed(1)}s`, group: PickupGroup.Attack });
      if (ab.tripleQTimer > 0.05) pills.push({ label: "TRIPLE Q", timer: `${ab.tripleQTimer.toFixed(1)}s`, group: PickupGroup.Attack });
      if (ab.explosiveKillsTimer > 0.05) pills.push({ label: "EXPLOSIVO", timer: `${ab.explosiveKillsTimer.toFixed(1)}s`, group: PickupGroup.Attack });
      if (ab.slowMinionsTimer > 0.05) pills.push({ label: "ESCARCHA", timer: `${ab.slowMinionsTimer.toFixed(1)}s`, group: PickupGroup.Control });
      if (ab.hasShield) pills.push({ label: "ESCUDO", timer: "1 HIT", group: PickupGroup.Control });
      if (ab.speedHasteTimer > 0.05) pills.push({ label: "PRISA", timer: `${ab.speedHasteTimer.toFixed(1)}s`, group: PickupGroup.Tempo });

      const buffRowY = p.invulnTimer > 0.22 ? slotY - 46 : slotY - 29;
      if (pills.length > 0) {
        const pillGap = 7;
        ctx.font = `700 11px ${FONT_UI}`;
        const widths = pills.map((pl) => ctx.measureText(`${pl.label} ${pl.timer}`).width + 18);
        const totalW = widths.reduce((a, b) => a + b, 0) + pillGap * (pills.length - 1);
        let bx = cx - totalW * 0.5;
        for (let i = 0; i < pills.length; ++i) {
          const pl = pills[i];
          const pw = widths[i];
          const pal = pickupGroupHex(pl.group);
          ctx.save();
          ctx.fillStyle = pal.pillBg;
          ctx.strokeStyle = pal.rule;
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.roundRect(bx, buffRowY, pw, 20, 6);
          ctx.fill();
          ctx.stroke();
          drawOutlinedText(ctx, `${pl.label} ${pl.timer}`, bx + pw * 0.5, buffRowY + 4, `700 11px ${FONT_UI}`, pal.title, "center");
          ctx.restore();
          bx += pw + pillGap;
        }
      }

      if (p.invulnTimer > 0.22) {
        const maxBar = p.bossReviveBlink ? cfg.bossReviveInvulnDuration : 1.65;
        const frac = clamp(p.invulnTimer / Math.max(0.1, maxBar), 0, 1);
        const ibW = 216;
        const ibY = slotY - 14;
        const invTxt = p.bossReviveBlink
          ? `ZONA SEGURA · INVULNERABLE ${p.invulnTimer.toFixed(1)}s`
          : `INVULNERABLE ${p.invulnTimer.toFixed(1)}s`;
        const invCol = p.bossReviveBlink && Math.sin(tNow * 32) > 0 ? kGoldBright : kTealBright;
        drawOutlinedText(ctx, invTxt, cx, ibY - 16, `700 12.5px ${FONT_UI}`, invCol, "center");
        ctx.fillStyle = "rgba(6, 12, 20, 0.70)";
        ctx.fillRect(cx - ibW * 0.5, ibY, ibW, 6);
        const grad = ctx.createLinearGradient(cx - ibW * 0.5, 0, cx + ibW * 0.5, 0);
        grad.addColorStop(0, kTealArcane);
        grad.addColorStop(1, invCol);
        ctx.fillStyle = grad;
        ctx.fillRect(cx - ibW * 0.5, ibY, ibW * frac, 6);
      }

      drawSkillMedallion(ctx, startX, slotY, boxSize, keyCodeLabel(settings.keys.castQ), p.qCooldownLeft, world.effectiveQCooldown, 0, this.slotReadyFlash[0], world.isElectroCoop);
      drawSkillMedallion(ctx, startX + (boxSize + gap), slotY, boxSize, keyCodeLabel(settings.keys.castE), p.eCooldownLeft, cfg.eCooldown, 1, this.slotReadyFlash[1], world.isElectroCoop);
      if (world.isCastigoActive) {
        drawCastigoMedallion(
          ctx,
          startX + (boxSize + gap) * 2,
          slotY,
          boxSize,
          keyCodeLabel(settings.keys.castF),
          world.boss.executeReady,
          world.isPlayerInCastigoRange(),
          world.boss.castigoDenyFlash,
          tNow
        );
      } else {
        drawSkillMedallion(ctx, startX + (boxSize + gap) * 2, slotY, boxSize, keyCodeLabel(settings.keys.castF), p.fCooldownLeft, cfg.fCooldown, 2, this.slotReadyFlash[2], world.isElectroCoop);
      }
      drawSkillMedallion(ctx, startX + (boxSize + gap) * 3, slotY, boxSize, keyCodeLabel(settings.keys.castR), p.rCooldownLeft, cfg.rCooldown, 3, this.slotReadyFlash[3], world.isElectroCoop);

      // Left Floating Stat: BAJAS
      const lx = startX - 96;
      const lCy = slotY + boxSize * 0.55;
      drawTargetIcon(ctx, lx + 10, lCy, 6.5, kGoldAntique);
      drawOutlinedText(ctx, String(world.kills), lx + 24, lCy - 14, `700 18px ${FONT_TITLE}`, kTextIvory);
      drawOutlinedText(ctx, "BAJAS", lx + 24, lCy + 6, `700 10.5px ${FONT_UI}`, kTextSlate);

      // Right Floating Stat: DISTANCIA km
      const rx = startX + slotsW + 24;
      const rCy = slotY + boxSize * 0.55;
      const moving = this.moveActivitySmoothed > 0.15;
      drawStrideChevrons(ctx, rx + 8, rCy, 6.8, moving ? kTealBright : "rgba(115, 140, 158, 0.86)");
      const kmTxt = world.distanceKm.toFixed(2);
      const kmFont = `700 17.5px ${FONT_TITLE}`;
      ctx.font = kmFont;
      const kw = ctx.measureText(kmTxt).width;
      drawOutlinedText(ctx, kmTxt, rx + 22, rCy - 14, kmFont, kTextIvory);
      drawOutlinedText(ctx, "km", rx + 22 + kw + 3, rCy - 10, `700 11.5px ${FONT_UI}`, kTealBright);
      drawOutlinedText(ctx, "DISTANCIA", rx + 22, rCy + 5.5, `700 10.5px ${FONT_UI}`, kTextSlate);

      const actMaxW = 74;
      const actW = actMaxW * clamp(this.moveActivitySmoothed, 0, 1);
      ctx.fillStyle = "rgba(6, 12, 20, 0.58)";
      ctx.fillRect(rx + 22, rCy + 20, actMaxW, 2.5);
      if (actW > 1) {
        const grad = ctx.createLinearGradient(rx + 22, 0, rx + 22 + actW, 0);
        grad.addColorStop(0, kTealArcane);
        grad.addColorStop(1, kTealBright);
        ctx.fillStyle = grad;
        ctx.fillRect(rx + 22, rCy + 20, actW, 2.5);
      }
    }

    // ========================================================================
    // 1F. Top-Right Frameless FPS / WebGL2 Telemetry
    // ========================================================================
    {
      const res = engine.internalResolution;
      const perf = `${Math.round(this.fpsSmoothed)} FPS · ${res.height}p ${engine.hdrModeLabel}`;
      drawOutlinedText(ctx, perf, rightEdge - 16, topEdge + 14, `700 12.5px ${FONT_UI}`, "rgba(158, 244, 204, 0.92)", "right");
    }
  }
}
