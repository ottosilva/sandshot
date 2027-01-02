// WebGL2 (GLSL ES 3.00) multi-pass HD-2D Pixel-Voxel shader suite for Sandshot 2.5D
// 1:1 visual port of the Twilight-Emerald Open-360° Waterfall Glade, baked 1024x512 HD-2D
// sprite & normal atlas, live pixel-sand CA with waterfall evaporation/refill, fluid smoke,
// 2.5D stepped voxel scenery, smooth dynamic lighting, emissive-masked Bloom, and ACES.

export const QUAD_VS = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vec2 pos = vec2((gl_VertexID == 1) ? 3.0 : -1.0, (gl_VertexID == 2) ? 3.0 : -1.0);
  vUv = pos * 0.5 + 0.5;
  gl_Position = vec4(pos, 0.0, 1.0);
}
`;

const COMMON_GLSL = `
const int MAT_GRASS       = 0;
const int MAT_DIRT        = 1;
const int MAT_STONE_TILE  = 2;
const int MAT_WATER       = 3;
const int MAT_FIRE        = 4;
const int MAT_EMBER       = 5;
const int MAT_ASH         = 6;
const int MAT_SCORCH      = 7;
const int MAT_ARMOR_SHARD = 8;
const int MAT_SKULL       = 9;
const int MAT_BUSH        = 10;
const int MAT_CLIFF       = 11;
const int MAT_RUNE        = 12;
const int MAT_MOSS        = 13;
const int MAT_SHORE       = 14;
const int MAT_AMBER       = 15;

const int EV_FOOTSTEP         = 0;
const int EV_FIREBALL_TRAIL   = 1;
const int EV_FIREBALL_EXPLODE = 3;
const int EV_NPC_DEATH        = 5;
const int EV_FLASH_ORIGIN     = 6;
const int EV_FLASH_DEST       = 7;
const int EV_PLAYER_HIT       = 9;
const int EV_CHAOS_EXPLOSION  = 10;
const int EV_HEART_SPAWN      = 13;
const int EV_HEART_PICKUP     = 14;
const int EV_REVIVE_EXPLOSION = 15;
const int EV_RICOCHET_TRAIL   = 16;
const int EV_LOL_FLASH        = 17;
const int EV_WATER_EVAPORATE  = 18;
const int EV_RAIN_FALL        = 19;
const int EV_SHORT_CIRCUIT    = 20;
const int EV_WATER_TRAIL      = 21;
const int EV_PICKUP_TREASURE  = 22;
const int EV_PICKUP_ATTACK    = 23;
const int EV_PICKUP_CONTROL   = 24;
const int EV_PICKUP_TEMPO     = 25;
const int EV_BOSS_SPAWN       = 26;
const int EV_BOSS_IMPACT      = 27;
const int EV_CASTIGO_SMITE    = 28;
const int EV_BOSS_DEATH       = 29;
const int EV_BOSS_SAFE_REVIVE = 30;

const float kArenaW   = 960.0;
const float kArenaH   = 540.0;
const float kCamD0    = 1.24;
const float kCamD1    = 0.78;
const float kCamTopY  = 0.11;
const float kCamBotY  = 0.94;
const float kCamScaleX = 1.00;
const float kCamLiftZ  = 0.92;

const vec2 kSanctuaryCenter = vec2(480.0, 270.0);
const vec2 kToKeyLight      = vec2(-0.780869, -0.624695);
const vec2 kWaterfallOrigin = vec2(215.0, 42.0);
const vec2 kWaterfallDrop   = vec2(236.0, 56.0);

const vec2 kBrazierPos[6] = vec2[6](
  vec2( 38.0, 162.0),
  vec2(362.0,  26.0),
  vec2(922.0, 162.0),
  vec2(836.0, 496.0),
  vec2(126.0, 496.0),
  vec2(586.0, 504.0)
);

const vec2 kGladeTreePos[10] = vec2[10](
  vec2(-46.0,  42.0),
  vec2( 22.0,  16.0),
  vec2( 96.0, -14.0),
  vec2(864.0, -14.0),
  vec2(938.0,  16.0),
  vec2(1006.0, 42.0),
  vec2(898.0, 514.0),
  vec2(768.0, 540.0),
  vec2(192.0, 540.0),
  vec2( 62.0, 514.0)
);

const vec2 kFallenColPos[2] = vec2[2](
  vec2(902.0, 296.0),
  vec2(268.0, 508.0)
);
const vec2 kFallenColDir[2] = vec2[2](
  vec2(0.28, 0.96),
  vec2(0.95, 0.31)
);

// Lossless RGBA8 sand cell packing:
//   r = matId (0..15) / 255
//   g = heat  (0..255) / 255
//   b = shade (0..255) / 255
//   a = ((aux6 & 63) | ((flags & 3) << 6)) / 255
vec4 packCell(int matId, int heat, int shade, int aux6, int flags) {
  int aByte = (clamp(aux6, 0, 63) & 63) | ((clamp(flags, 0, 3) & 3) << 6);
  return vec4(
    float(clamp(matId, 0, 15)) / 255.0,
    float(clamp(heat, 0, 255)) / 255.0,
    float(clamp(shade, 0, 255)) / 255.0,
    float(aByte) / 255.0
  );
}

int cellMat(vec4 c)   { return int(floor(c.r * 255.0 + 0.5)); }
int cellHeat(vec4 c)  { return int(floor(c.g * 255.0 + 0.5)); }
int cellShade(vec4 c) { return int(floor(c.b * 255.0 + 0.5)); }
int cellAux6(vec4 c)  { return int(floor(c.a * 255.0 + 0.5)) & 63; }
int cellFlags(vec4 c) { return (int(floor(c.a * 255.0 + 0.5)) >> 6) & 3; }

uint pcgHash(uint v) {
  uint state = v * 747796405u + 2891336453u;
  uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}

uint hash3(uvec3 p) {
  return pcgHash(p.x ^ pcgHash(p.y ^ pcgHash(p.z)));
}

float hashFloat(uvec3 p) {
  return float(hash3(p) & 0x00FFFFFFu) / 16777216.0;
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  ivec2 ii = ivec2(i);
  float a = hashFloat(uvec3(uint(ii.x + 10000), uint(ii.y + 10000), 17u));
  float b = hashFloat(uvec3(uint(ii.x + 10001), uint(ii.y + 10000), 17u));
  float c = hashFloat(uvec3(uint(ii.x + 10000), uint(ii.y + 10001), 17u));
  float d = hashFloat(uvec3(uint(ii.x + 10001), uint(ii.y + 10001), 17u));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; ++i) {
    v += a * valueNoise(p);
    p = p * 2.03 + vec2(17.1, 31.7);
    a *= 0.5;
  }
  return v;
}

float sdSegment(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
  return length(pa - ba * h);
}

vec2 projectArenaToScreenUv(vec2 arenaPos, float z, out float invDepth) {
  float u = arenaPos.x / kArenaW;
  float v = arenaPos.y / kArenaH;
  float d = mix(kCamD0, kCamD1, clamp(v, -0.35, 1.35));
  invDepth = 1.0 / max(d, 0.25);
  float sx = 0.5 + (u - 0.5) * (kCamScaleX * invDepth);
  float tNorm = (v * kCamD1) * invDepth;
  float sy = mix(kCamTopY, kCamBotY, tNorm) - (z / kArenaH) * (kCamLiftZ * invDepth);
  return vec2(sx, sy);
}

vec2 unprojectScreenToArena(vec2 suv, out float invDepth) {
  float tNorm = (suv.y - kCamTopY) / (kCamBotY - kCamTopY);
  float denom = max(0.08, kCamD1 + tNorm * (kCamD0 - kCamD1));
  float v = (tNorm * kCamD0) / denom;
  float d = mix(kCamD0, kCamD1, v);
  invDepth = 1.0 / max(d, 0.25);
  float u = 0.5 + (suv.x - 0.5) * (d / kCamScaleX);
  return vec2(u * kArenaW, v * kArenaH);
}

float evalWaterSdf(vec2 a) {
  vec2 pTop = (a - vec2(268.0, 96.0)) / vec2(62.0, 30.0);
  float dTop = (length(pTop) - 1.0) * 32.0;

  float dS0 = sdSegment(a, vec2(298.0, 102.0), vec2(430.0, 120.0)) - 13.0;
  float dS1 = sdSegment(a, vec2(430.0, 120.0), vec2(576.0, 152.0)) - 12.0;
  float dS2 = sdSegment(a, vec2(576.0, 152.0), vec2(648.0, 242.0)) - 11.5;
  float dS3 = sdSegment(a, vec2(648.0, 242.0), vec2(636.0, 344.0)) - 12.0;
  float dS4 = sdSegment(a, vec2(636.0, 344.0), vec2(666.0, 376.0)) - 13.5;

  vec2 pBot = (a - vec2(692.0, 404.0)) / vec2(74.0, 36.0);
  float dBot = (length(pBot) - 1.0) * 38.0;

  float d = min(dTop, dBot);
  d = min(d, min(min(dS0, dS1), min(dS2, min(dS3, dS4))));

  float wob = (valueNoise(a * 0.055 + vec2(3.1, 7.9)) - 0.5) * 9.5
            + (valueNoise(a * 0.14  + vec2(11.4, 2.3)) - 0.5) * 3.5;
  return d + wob;
}

// Winding center X of the elevated creek entering from off-screen north, anchored cleanly at the lip!
float evalWaterfallStreamX(float y) {
  float yClamped = min(y, 36.0);
  float northT = clamp((36.0 - yClamped) / 180.0, 0.0, 1.0);
  return 246.0 - northT * 46.0 + sin((yClamped - 36.0) * 0.042) * 11.0;
}

// Seamless elevated mossy ridge & carved waterfall gorge entering from off-screen north (y = -184..82)
// isFallsFace: 0.0 = mossy cliff rock, 1.0 = vertical cascading waterfall, 2.0 = elevated upper river channel
float evalWaterfallOutcropH(vec2 vp, out float isFallsFace) {
  isFallsFace = 0.0;
  if (vp.x < 96.0 || vp.x > 328.0 || vp.y < -184.0 || vp.y > 82.0) return 0.0;

  float streamCenterX = evalWaterfallStreamX(vp.y);
  float northT = clamp((36.0 - min(vp.y, 36.0)) / 180.0, 0.0, 1.0);
  float nBroad = valueNoise(vp * 0.032 + vec2(2.3, 4.1));
  float nRock  = valueNoise(vp * 0.068 + vec2(5.4, 1.8));
  float nFine  = valueNoise(vp * 0.16  + vec2(1.7, 9.3));

  float lipY = 36.0 + sin((vp.x - 246.0) * 0.18) * 2.5 + (nFine - 0.5) * 3.0;
  float dropT = clamp((vp.y - lipY) / 31.0, 0.0, 1.0);
  float chuteHalfW = (vp.y < lipY)
    ? (14.5 + sin(vp.y * 0.055) * 1.5 + (nFine - 0.5) * 2.4)
    : (mix(14.8, 19.8, dropT) + (nFine - 0.5) * 2.6);
  float chuteDist = abs(vp.x - streamCenterX) / max(chuteHalfW, 6.0);

  if (vp.y >= lipY && vp.y <= lipY + 31.5 && chuteDist < 1.0) {
    float fallH = mix(26.0, 2.2, pow(dropT, 1.45)) + (1.0 - chuteDist * chuteDist) * 1.6;
    isFallsFace = 1.0;
    return floor(max(2.2, fallH) / 2.2) * 2.2;
  }

  vec2 d = vp - vec2(230.0, 22.0);
  vec2 ell = vec2(d.x / 78.0, d.y / 44.0);
  float frontMask = 1.0 - (length(ell) + (nBroad - 0.5) * 0.28 + (nRock - 0.5) * 0.22);

  float bankDist = abs(vp.x - streamCenterX);
  float bankHalfW = mix(56.0, 44.0, northT) + (nBroad - 0.5) * 28.0 + (nRock - 0.5) * 12.0;
  float ridgeMask = (vp.y < 48.0) ? ((1.0 - bankDist / max(bankHalfW, 18.0)) * smoothstep(50.0, 22.0, vp.y)) : 0.0;

  float mask = max(frontMask, ridgeMask);
  if (mask <= 0.0) return 0.0;

  if (vp.y < lipY && chuteDist < 1.0) {
    float riverH = 26.0 + (1.0 - chuteDist * chuteDist) * 0.9;
    isFallsFace = 2.0;
    return floor(riverH / 2.2) * 2.2;
  }

  if (vp.y > lipY + 20.0 && chuteDist < 1.25) {
    mask *= smoothstep(lipY + 28.0, lipY + 18.0, vp.y);
    if (mask <= 0.02) return 0.0;
  }

  float rawH = 5.5 + smoothstep(0.0, 0.56, mask) * 27.5 + nRock * 5.2;
  if (chuteDist >= 1.0 && chuteDist < 1.65) {
    rawH = max(rawH, 30.5 + nRock * 4.5);
  }
  return floor(max(2.2, rawH) / 2.2) * 2.2;
}

// Mode B (Cortocircuito): Stepped High-Voltage Main Transformer Bank (upper-left corner)
float evalSubstationBankH(vec2 vp, out float partType) {
  partType = 0.0;
  if (vp.x < 105.0 || vp.x > 322.0 || vp.y < -150.0 || vp.y > 76.0) return 0.0;

  vec2 dpBase = abs(vp - vec2(220.0, 12.0)) - vec2(84.0, 48.0);
  if (dpBase.x > 0.0 || dpBase.y > 0.0) {
    if (vp.y < 12.0 && abs(vp.x - 220.0) < 62.0) {
      float ridge = 14.0 + 4.0 * step(abs(vp.x - 220.0), 42.0);
      if (abs(vp.x - 196.0) < 6.0 || abs(vp.x - 244.0) < 6.0) {
        partType = 2.0;
        return 28.0;
      }
      return ridge;
    }
    return 0.0;
  }

  float h = 8.8;
  vec2 tL = abs(vp - vec2(182.0, 10.0)) - vec2(26.0, 26.0);
  vec2 tR = abs(vp - vec2(256.0, 10.0)) - vec2(26.0, 26.0);
  if (tL.x <= 0.0 && tL.y <= 0.0) {
    h = 26.4;
    if (abs(vp.x - 182.0) > 20.0 || abs(vp.y - 10.0) > 20.0) {
      partType = 1.0;
      h = 22.0 + 2.2 * step(0.0, sin((vp.x + vp.y) * 1.1));
    }
  } else if (tR.x <= 0.0 && tR.y <= 0.0) {
    h = 26.4;
    if (abs(vp.x - 256.0) > 20.0 || abs(vp.y - 10.0) > 20.0) {
      partType = 1.0;
      h = 22.0 + 2.2 * step(0.0, sin((vp.x + vp.y) * 1.1));
    }
  }

  if (length(vp - vec2(174.0, 18.0)) < 5.2 || length(vp - vec2(192.0, 18.0)) < 5.2 ||
      length(vp - vec2(248.0, 18.0)) < 5.2 || length(vp - vec2(266.0, 18.0)) < 5.2) {
    partType = 2.0;
    return 37.4;
  }
  return floor(h / 2.2) * 2.2;
}

float evalConduitTrenchSdf(vec2 a) {
  float d0 = sdSegment(a, vec2(220.0, 68.0), vec2(375.0, 145.0)) - 9.0;
  float d1 = sdSegment(a, vec2(585.0, 145.0), vec2(775.0, 145.0)) - 8.5;
  float d2 = sdSegment(a, vec2(775.0, 145.0), vec2(775.0, 395.0)) - 8.5;
  float d3 = sdSegment(a, vec2(185.0, 395.0), vec2(375.0, 395.0)) - 8.5;
  return min(min(d0, d1), min(d2, d3));
}

vec3 fireColour(float t) {
  t = clamp(t, 0.0, 1.0);
  vec3 deepRed = vec3(0.45, 0.025, 0.005);
  vec3 orange  = vec3(1.15, 0.34,  0.03);
  vec3 gold    = vec3(1.45, 0.92,  0.22);
  vec3 core    = vec3(1.90, 1.65,  0.95);
  if (t < 0.38) return mix(deepRed, orange, t / 0.38);
  if (t < 0.78) return mix(orange, gold, (t - 0.38) / 0.40);
  return mix(gold, core, (t - 0.78) / 0.22);
}

vec3 flameTone(vec3 rgb) {
  float m = max(rgb.r, max(rgb.g, rgb.b));
  if (m < 1e-4) return vec3(0.0);
  float I = m / (1.0 + m * 0.90);
  vec3 norm = rgb / m;
  float warmness = smoothstep(0.06, 0.38, (rgb.r - rgb.b) / m);
  vec3 warmCol = fireColour(clamp(1.0 - exp(-m * 0.22), 0.0, 1.0)) * I * 0.88;
  vec3 coolCol = pow(max(norm, vec3(0.0)), vec3(mix(1.30, 0.95, I * I))) * I * 1.18;
  return mix(coolCol, warmCol, warmness);
}
`;

// ============================================================================
// 1. Terrain Init Fragment Shader (baked once on startup & reset -> uGroundBase, uSand0, uSand1)
// ============================================================================
export const TERRAIN_INIT_FS = `#version 300 es
precision highp float;
precision highp int;
in vec2 vUv;
out vec4 outSand;
uniform int uGameMode;
${COMMON_GLSL}

void main() {
  vec2 arenaPos = vUv * vec2(kArenaW, kArenaH);
  vec2 qPos = floor(arenaPos / 1.8) * 1.8;
  float grain = hashFloat(uvec3(uvec2(ivec2(qPos) + 500), 91u));
  float nBig  = fbm(qPos * 0.011 + vec2(3.2, 7.4));
  float nMid  = fbm(qPos * 0.036 + vec2(12.1, 4.9));
  float nFine = valueNoise(qPos * 0.16);
  float tuft  = valueNoise(floor(arenaPos / 3.0) * 0.32 + vec2(5.1, 9.7));

  if (uGameMode == 1) {
    // MODE B (Cortocircuito): High-Voltage Industrial Substation Concrete Yard
    int matId = MAT_DIRT;
    int heat = 0;

    vec2 slabId = floor(arenaPos / 36.0);
    vec2 slabF  = fract(arenaPos / 36.0);
    float slabTone = hashFloat(uvec3(uvec2(ivec2(slabId) + 700), 19u));
    bool joint = (slabF.x < 0.038 || slabF.y < 0.038);
    float wear = fbm(qPos * 0.025 + vec2(9.4, 2.7));
    float shBase = joint ? 0.10 : (0.28 + 0.28 * slabTone + 0.22 * wear + 0.14 * grain);
    int shade = int(clamp(shBase * 255.0, 0.0, 255.0));
    int aux6  = int(clamp((joint ? 0.08 : (0.28 + 0.50 * nFine)) * 63.0, 0.0, 63.0));

    vec2 relC = arenaPos - kSanctuaryCenter;
    float rC = length(relC);
    float angC = atan(relC.y, relC.x);
    float edgeDist = min(min(arenaPos.x, kArenaW - arenaPos.x), min(arenaPos.y, kArenaH - arenaPos.y));
    if (edgeDist < 62.0 + (nBig - 0.5) * 26.0 && abs(relC.x) > 48.0 && abs(relC.y) > 42.0) {
      matId = MAT_GRASS;
      shade = int(clamp((0.20 + 0.45 * nFine + 0.22 * grain) * 255.0, 0.0, 255.0));
      aux6  = int(clamp(nMid * 50.0, 0.0, 50.0));
    }

    bool inCardX = (abs(relC.y) < 26.0);
    bool inCardY = (abs(relC.x) < 28.0);
    if (inCardX || inCardY) {
      matId = MAT_STONE_TILE;
      vec2 plateF = fract(arenaPos / 14.0);
      bool seam = (plateF.x < 0.07 || plateF.y < 0.07);
      bool diamond = (abs(fract((arenaPos.x + arenaPos.y) * 0.22) - 0.5) < 0.16 &&
                      abs(fract((arenaPos.x - arenaPos.y) * 0.22) - 0.5) < 0.16);
      shade = int(clamp((seam ? 0.16 : (0.36 + (diamond ? 0.20 : 0.0) + 0.16 * grain)) * 255.0, 0.0, 255.0));
      aux6  = 11;

      bool curbEdge = (inCardX && abs(relC.y) > 21.5 && abs(relC.x) > 120.0) ||
                      (inCardY && abs(relC.x) > 23.5 && abs(relC.y) > 120.0);
      if (curbEdge) {
        float stripe = step(0.5, fract((arenaPos.x + arenaPos.y) * 0.075));
        aux6  = (stripe > 0.5) ? 58 : 3;
        shade = (stripe > 0.5) ? 210 : 28;
      }
    }

    if (rC < 124.0) {
      matId = MAT_STONE_TILE;
      vec2 tileF = fract(arenaPos / 18.0);
      bool seam = (tileF.x < 0.06 || tileF.y < 0.06);
      shade = int(clamp((seam ? 0.18 : (0.34 + 0.26 * nMid + 0.14 * grain)) * 255.0, 0.0, 255.0));
      aux6  = 12;

      if (rC >= 109.0 && rC <= 123.0) {
        float stripe = step(0.5, fract((arenaPos.x + arenaPos.y) * 0.068));
        aux6  = (stripe > 0.5) ? 58 : 3;
        shade = (stripe > 0.5) ? 215 : 25;
      }

      float spokeMod = abs(fract((angC + 3.14159265) / (6.2831853 / 8.0)) - 0.5);
      bool onBusRing = (abs(rC - 94.5) < 3.6);
      bool onInnerRing = (abs(rC - 34.0) < 2.6);
      bool onSpoke = (rC > 34.0 && rC < 94.5 && spokeMod < (0.042 / max(rC / 60.0, 0.45)));
      if (onBusRing || onInnerRing || onSpoke) {
        matId = MAT_RUNE;
        heat  = 74;
        shade = 210;
        aux6  = int(clamp(fract((angC + 3.14159265) / 6.2831853) * 63.0, 0.0, 63.0));
      }

      if (rC < 30.0) {
        vec2 lp = relC;
        bool boltTop = (lp.y <= 2.0 && lp.y >= -18.0 && abs(lp.x - (-lp.y * 0.32 - 2.0)) < 4.2);
        bool boltMid = (abs(lp.y) < 3.2 && lp.x >= -9.0 && lp.x <= 9.0);
        bool boltBot = (lp.y >= -2.0 && lp.y <= 18.0 && abs(lp.x - (-lp.y * 0.32 + 2.0)) < 4.2);
        if (boltTop || boltMid || boltBot) {
          aux6  = 58;
          shade = 230;
        }
      }
    }

    float dTrench = evalConduitTrenchSdf(arenaPos);
    if (dTrench < 0.0 && rC > 124.0) {
      matId = MAT_SHORE;
      float slot = step(0.42, fract((arenaPos.x + arenaPos.y) * 0.24));
      shade = int(clamp((slot > 0.5 ? 0.54 : 0.14) * 255.0, 0.0, 255.0));
      aux6  = int(clamp((1.0 - clamp(-dTrench / 9.0, 0.0, 1.0)) * 63.0, 0.0, 63.0));
    }

    float partType = 0.0;
    if (evalSubstationBankH(arenaPos, partType) > 0.0) {
      matId = MAT_CLIFF;
      shade = int(clamp((0.28 + 0.35 * grain) * 255.0, 0.0, 255.0));
      aux6  = int(partType * 20.0);
    }

    const vec2 kJunctionPos[6] = vec2[6](
      vec2(178.0, 188.0), vec2(342.0, 422.0), vec2(624.0, 86.0),
      vec2(812.0, 212.0), vec2(820.0, 368.0), vec2(190.0, 392.0)
    );
    for (int j = 0; j < 6; ++j) {
      vec2 dj = abs(arenaPos - kJunctionPos[j]);
      if (dj.x < 10.0 && dj.y < 8.5 && matId != MAT_CLIFF) {
        matId = MAT_BUSH;
        bool rim = (dj.x > 8.0 || dj.y > 6.8);
        shade = rim ? 195 : int(clamp((0.24 + 0.30 * grain) * 255.0, 0.0, 255.0));
        aux6  = rim ? 58 : 15;
      }
    }

    outSand = packCell(matId, heat, shade, aux6, 0);
    return;
  }

  int matId = MAT_GRASS;
  int heat  = 0;
  int shade = int(clamp((0.26 + 0.44 * nMid + 0.18 * tuft + 0.12 * grain) * 255.0, 0.0, 255.0));
  float flowerCluster = valueNoise(arenaPos * 0.032 + vec2(27.0, 14.0));
  float flowerRoll = hashFloat(uvec3(uvec2(ivec2(floor(arenaPos / 2.6)) + 300), 41u));
  int aux6 = int(clamp((0.25 + 0.56 * nFine) * 58.0, 0.0, 56.0));
  if (flowerCluster > 0.62 && flowerRoll > 0.968) {
    aux6 = (flowerRoll > 0.985) ? 63 : 61;
  }

  vec2 relC = arenaPos - kSanctuaryCenter;
  float rC = length(relC);
  float angC = atan(relC.y, relC.x);

  float wN = abs((arenaPos.x - 492.0) + (nBig - 0.5) * 52.0);
  float wS = abs((arenaPos.x - 476.0) + (nBig - 0.5) * 48.0);
  float wW = abs((arenaPos.y - 274.0) + (nBig - 0.5) * 44.0);
  float wE = abs((arenaPos.y - 266.0) + (nBig - 0.5) * 46.0);
  float pN = (arenaPos.y < kSanctuaryCenter.y) ? wN : 999.0;
  float pS = (arenaPos.y > kSanctuaryCenter.y) ? wS : 999.0;
  float pW = (arenaPos.x < kSanctuaryCenter.x) ? wW : 999.0;
  float pE = (arenaPos.x > kSanctuaryCenter.x) ? wE : 999.0;
  float pNE = sdSegment(arenaPos, kSanctuaryCenter + vec2(85.0, -40.0), vec2(930.0, 62.0)) + (nBig - 0.5) * 26.0;
  float pSW = sdSegment(arenaPos, kSanctuaryCenter + vec2(-85.0, 48.0), vec2(40.0, 480.0)) + (nBig - 0.5) * 26.0;

  float mainPath = min(min(pN, pS), min(pW, pE));
  float diagPath = min(pNE, pSW);
  float pathW = 28.0 + (nMid - 0.5) * 16.0;

  if (mainPath < pathW || diagPath < pathW * 0.78) {
    float edge = clamp(min(mainPath / pathW, diagPath / (pathW * 0.78)), 0.0, 1.0);
    matId = MAT_DIRT;
    shade = int(clamp((0.34 + 0.40 * (1.0 - edge) + 0.22 * grain) * 255.0, 0.0, 255.0));
    aux6  = int(clamp((0.26 + 0.65 * nFine) * 63.0, 0.0, 63.0));

    if (rC > 116.0 && rC < 305.0 && mainPath < 22.0) {
      vec2 tileP = floor(arenaPos / vec2(17.0, 13.0));
      vec2 tileF = fract(arenaPos / vec2(17.0, 13.0));
      float tRnd = hashFloat(uvec3(uvec2(ivec2(tileP) + 200), 13u));
      float keepProb = mix(0.72, 0.18, clamp((rC - 116.0) / 185.0, 0.0, 1.0));
      if (tRnd < keepProb && tileF.x > 0.12 && tileF.x < 0.88 && tileF.y > 0.14 && tileF.y < 0.86) {
        matId = MAT_STONE_TILE;
        float bevel = (1.0 - tileF.y) * 0.24 + (1.0 - tileF.x) * 0.16;
        shade = int(clamp((0.36 + 0.34 * tRnd + bevel + 0.12 * grain) * 255.0, 0.0, 255.0));
        aux6  = 10;
      }
    }
  }

  if (rC < 121.0) {
    float rimN = (nMid - 0.5) * 4.5;
    if (rC < 118.0 + rimN) {
      bool isSeam = false;
      float ringW = 19.0;
      float ringIdx = floor(rC / ringW);
      float ringF   = fract(rC / ringW);
      float segCount = (ringIdx < 1.5) ? 8.0 : ((ringIdx < 3.5) ? 16.0 : ((ringIdx < 5.5) ? 24.0 : 32.0));
      float segAngle = (angC + 3.14159265) / 6.2831853 * segCount + mod(ringIdx, 2.0) * 0.5;
      float segIdx = floor(segAngle);
      float segF   = fract(segAngle);

      float radialSeam = abs(ringF - 0.5);
      float angSeam    = abs(segF - 0.5);
      float slabRnd = hashFloat(uvec3(uint(ringIdx) + 10u, uint(segIdx) + 100u, 53u));

      if (radialSeam > 0.455 || angSeam > (0.470 - 0.012 / max(ringIdx, 1.0))) {
        isSeam = true;
      }
      bool brokenSlab = (rC > 44.0 && slabRnd < 0.13 && nMid > 0.48);

      if (brokenSlab || isSeam) {
        matId = (isSeam && rC < 96.0 && nFine < 0.45) ? MAT_DIRT : MAT_MOSS;
        shade = int(clamp((0.28 + 0.48 * nFine + 0.18 * grain) * 255.0, 0.0, 255.0));
        aux6  = int(clamp(nMid * 48.0, 0.0, 48.0));
      } else {
        matId = MAT_STONE_TILE;
        float bevel = (0.5 - ringF) * 0.22 + (0.5 - segF) * 0.16;
        shade = int(clamp((0.40 + 0.28 * slabRnd + bevel + 0.12 * grain) * 255.0, 0.0, 255.0));
        aux6  = int(clamp((0.18 + 0.25 * nFine) * 48.0, 0.0, 30.0));

        if (rC < 37.0) {
          float starAng = abs(fract((angC + 3.14159265) / (6.2831853 / 8.0)) - 0.5) * 2.0;
          float rayLen = mix(35.0, 16.0, starAng);
          bool inSunRing = (abs(rC - 13.5) < 2.2) || (rC < 8.5);
          bool inSunRay  = (rC >= 13.0 && rC <= rayLen && abs(rC - rayLen) < 4.5);
          bool inOuterRim = (abs(rC - 35.5) < 1.8);
          if ((inSunRing || inSunRay || inOuterRim) && nFine > 0.20) {
            aux6 = 56;
            shade = int(clamp((0.62 + 0.22 * (1.0 - rC / 38.0) + 0.12 * grain) * 255.0, 0.0, 255.0));
          }
        }

        if (rC > 87.0 && rC < 105.0) {
          float rLocal = (rC - 87.0) / 18.0;
          float aSector = fract((angC + 3.14159265) / (6.2831853 / 16.0));
          int glyphId = int(floor((angC + 3.14159265) / (6.2831853 / 16.0))) & 15;
          vec2 g = vec2(aSector - 0.5, rLocal - 0.5) * vec2(2.6, 2.2);
          bool spine  = (abs(g.x) < 0.13 && abs(g.y) < 0.62);
          bool cross1 = (abs(g.y - 0.22) < 0.13 && abs(g.x) < 0.45);
          bool diag1  = (abs(g.x - g.y * 0.7) < 0.13 && abs(g.y) < 0.55);
          bool diag2  = (abs(g.x + g.y * 0.7) < 0.13 && abs(g.y) < 0.55);
          bool foot   = (abs(g.y + 0.36) < 0.12 && abs(g.x) < 0.40);
          bool glyphHit = false;
          int pat = glyphId & 3;
          if (pat == 0)      glyphHit = spine || cross1 || foot;
          else if (pat == 1) glyphHit = spine || diag1;
          else if (pat == 2) glyphHit = diag1 || diag2;
          else               glyphHit = spine || cross1 || diag2;

          if (glyphHit && abs(g.x) < 0.52 && abs(g.y) < 0.66) {
            matId = MAT_RUNE;
            heat  = 64;
            shade = 195;
            aux6  = glyphId * 4;
          }
        }
      }
    }
  }

  float dWater = evalWaterSdf(arenaPos);
  if (dWater < 11.5) {
    if (dWater < 0.0) {
      float st1 = length(arenaPos - vec2(636.0, 266.0));
      float st2 = length(arenaPos - vec2(654.0, 272.0));
      float st3 = length(arenaPos - vec2(490.0, 126.0));
      if (st1 < 7.5 || st2 < 6.8 || st3 < 7.2) {
        matId = MAT_STONE_TILE;
        shade = int(clamp((0.46 + 0.30 * grain) * 255.0, 0.0, 255.0));
        aux6  = 8;
      } else {
        matId = MAT_WATER;
        float depth01 = clamp(-dWater / 26.0, 0.0, 1.0);
        float peb = valueNoise(floor(arenaPos / 3.2) * 0.65 + vec2(8.3, 4.1));
        shade = int(clamp((0.30 + 0.52 * peb + 0.16 * grain) * 255.0, 0.0, 255.0));
        aux6  = int(clamp(depth01 * 63.0, 0.0, 63.0));
      }
    } else if (matId != MAT_STONE_TILE && matId != MAT_RUNE) {
      matId = (dWater < 5.5) ? MAT_SHORE : ((nFine > 0.56) ? MAT_MOSS : MAT_SHORE);
      float wet = 1.0 - clamp(dWater / 11.5, 0.0, 1.0);
      shade = int(clamp((0.28 + 0.36 * (1.0 - wet) + 0.24 * grain) * 255.0, 0.0, 255.0));
      aux6  = int(clamp(wet * 63.0, 0.0, 63.0));
    }
  }

  float isFallsFace = 0.0;
  float outcropH = evalWaterfallOutcropH(arenaPos, isFallsFace);
  if (outcropH > 0.0) {
    if (isFallsFace > 0.5) {
      matId = MAT_WATER;
      heat  = 0;
      shade = int(clamp((0.65 + 0.30 * grain) * 255.0, 0.0, 255.0));
      aux6  = 22;
    } else {
      matId = MAT_CLIFF;
      shade = int(clamp((0.30 + 0.45 * nMid + 0.20 * grain) * 255.0, 0.0, 255.0));
      aux6  = int(clamp(nFine * 63.0, 0.0, 63.0));
    }
  }

  if (matId == MAT_GRASS) {
    float minTreeD = 999.0;
    for (int i = 0; i < 10; ++i) {
      minTreeD = min(minTreeD, length(arenaPos - kGladeTreePos[i]));
    }
    bool isBush = (minTreeD < 92.0 && nMid > 0.44);
    const vec2 kBushPos[8] = vec2[8](
      vec2(178.0, 188.0),
      vec2(342.0, 422.0),
      vec2(624.0,  86.0),
      vec2(812.0, 212.0),
      vec2(820.0, 368.0),
      vec2(190.0, 392.0),
      vec2(562.0, 454.0),
      vec2(298.0, 182.0)
    );
    float bushEdge = 0.0;
    for (int b = 0; b < 8; ++b) {
      float bf = float(b);
      vec2 db = arenaPos - kBushPos[b];
      float d0 = length(db) / (15.5 + 3.0 * sin(bf * 2.1));
      float d1 = length(db - vec2(11.0 * cos(bf * 1.7), 8.5 * sin(bf * 2.3))) / 12.0;
      float d2 = length(db - vec2(-9.5 * sin(bf * 2.5), -8.0 * cos(bf * 1.3))) / 11.5;
      float dMin = min(d0, min(d1, d2)) + (nFine - 0.5) * 0.38 + (nMid - 0.5) * 0.30;
      if (dMin < 1.0) {
        isBush = true;
        bushEdge = max(bushEdge, clamp(1.0 - dMin, 0.0, 1.0));
      }
    }
    if (isBush) {
      matId = (bushEdge > 0.01 || nFine > 0.40) ? MAT_BUSH : MAT_MOSS;
      float leafCluster = valueNoise(floor(arenaPos / 2.2) * 0.52 + vec2(3.7, 8.1));
      float highlight = smoothstep(0.35, 0.85, leafCluster) * (0.45 + 0.55 * bushEdge);
      shade = int(clamp((0.16 + 0.58 * highlight + 0.20 * grain) * 255.0, 0.0, 255.0));
    }
  }

  vec2 skullPos[2] = vec2[2](
    vec2(kArenaW * 0.14, kArenaH * 0.72),
    vec2(kArenaW * 0.84, kArenaH * 0.18)
  );
  for (int s = 0; s < 2; ++s) {
    vec2 sp = floor((arenaPos - skullPos[s]) / 1.4) * 1.4;
    float cranium = length(sp * vec2(1.0, 1.15) - vec2(0.0, -2.0));
    float jaw = length(sp * vec2(1.35, 1.1) - vec2(0.0, 5.0));
    float eyeL = length(sp - vec2(-3.0, -0.5));
    float eyeR = length(sp - vec2( 3.0, -0.5));
    float nose = length(sp - vec2(0.0, 2.2));
    if (cranium < 7.8 || jaw < 4.8) {
      matId = MAT_SKULL;
      bool hollow = (eyeL < 2.0 || eyeR < 2.0 || nose < 1.2);
      shade = hollow ? 24 : int(clamp((0.64 + 0.25 * (1.0 - cranium / 8.5) + 0.08 * grain) * 255.0, 0.0, 255.0));
      aux6  = hollow ? 0 : 55;
    }
  }

  outSand = packCell(matId, heat, shade, aux6, 0);
}
`;

// ============================================================================
// 2. Static Lightmap Baker (baked once -> uLight 240x135 RGBA8)
//    R = directional sun/moon visibility + 10 corner tree dappled canopy shade
//    G = Brazier Group A (0,2,4) warm firelight
//    B = Brazier Group B (1,3,5) warm firelight
//    A = Multi-radius AO around waterfall bank & fallen columns
// ============================================================================
export const LIGHTMAP_BAKE_FS = `#version 300 es
precision highp float;
precision highp int;
in vec2 vUv;
out vec4 outLight;
${COMMON_GLSL}

void main() {
  vec2 a = vUv * vec2(kArenaW, kArenaH);

  // Soft shadow cast by localized waterfall outcrop along -kToKeyLight
  float keyVis = 1.0;
  for (int i = 1; i <= 10; ++i) {
    float stepDist = float(i) * 6.5;
    vec2 q = a + kToKeyLight * stepDist;
    float isF = 0.0;
    if (evalWaterfallOutcropH(q, isF) > 6.0 && isF < 0.5) {
      keyVis = min(keyVis, smoothstep(52.0, 68.0, stepDist) * 0.75 + 0.20);
      break;
    }
  }

  // Dappled woodland canopy shade ONLY around the 10 outer corner trees
  float canopy = 1.0;
  for (int i = 0; i < 10; ++i) {
    vec2 c = kGladeTreePos[i] - kToKeyLight * 28.0;
    float r = length((a - c) / vec2(68.0, 56.0)) + (valueNoise(a * 0.08) - 0.5) * 0.45;
    float leaf = smoothstep(0.38, 0.64, valueNoise(a * 0.15 + float(i) * 3.1));
    float shadeVal = mix(0.24 + 0.55 * leaf * smoothstep(0.30, 0.95, r), 1.0, smoothstep(0.75, 1.15, r));
    canopy = min(canopy, shadeVal);
  }
  float sunTotal = keyVis * canopy;

  // Six open perimeter braziers split into Group A (G) and Group B (B)
  float brazierA = 0.0;
  float brazierB = 0.0;
  for (int i = 0; i < 6; ++i) {
    vec2 bp = kBrazierPos[i];
    vec2 dV = a - bp;
    float dSq = dot(dV, dV);
    if (dSq < 250.0 * 250.0) {
      float att = 1.0 / (1.0 + dSq / (68.0 * 68.0));
      float fade = smoothstep(250.0, 175.0, sqrt(dSq));
      float contrib = att * fade;
      if ((i & 1) == 0) brazierA += contrib;
      else              brazierB += contrib;
    }
  }

  // Multi-radius AO around waterfall bank & 2 fallen ruin columns
  float ao = 1.0;
  float dBank = length((a - kWaterfallOrigin) / vec2(74.0, 48.0));
  ao = min(ao, mix(0.54, 1.0, smoothstep(0.85, 1.40, dBank)));
  for (int c = 0; c < 2; ++c) {
    vec2 p0 = kFallenColPos[c] - kFallenColDir[c] * 22.0;
    vec2 p1 = kFallenColPos[c] + kFallenColDir[c] * 22.0;
    float dc = sdSegment(a, p0, p1);
    ao = min(ao, mix(0.55, 1.0, smoothstep(5.0, 17.0, dc)));
  }

  outLight = vec4(clamp(sunTotal, 0.0, 1.0), clamp(brazierA, 0.0, 1.0), clamp(brazierB, 0.0, 1.0), clamp(ao, 0.0, 1.0));
}
`;

// ============================================================================
// 3. HD-2D Sprite Atlas MRT Baker (1024x512 baked ONCE at startup!)
// ============================================================================
// 3. HD-2D 1024x512 Sprite Atlas Baker (Split into 3 fast, FXC-friendly shaders!)
//    Pass 1a (Hero rows 0,1,2,7), 1b (Lancer rows 3,4,5), 1c (Heart+Brazier row 6)
//    Pass 2 (SPRITE_OUTLINE_FS): fast 4-texel neighbor outline
// ============================================================================
const SPRITE_BAKE_HELPERS = `
layout(location = 0) out vec4 outAlbedo;
layout(location = 1) out vec4 outNormal;

struct PixOut {
  vec3 col;
  float a;
  vec2 nxy;
  float em;
  float tag;
};

PixOut emptyPix() {
  PixOut o;
  o.col = vec3(0.0);
  o.a = 0.0;
  o.nxy = vec2(0.0);
  o.em = 0.0;
  o.tag = 0.0;
  return o;
}

float sdBox2D(vec2 p, vec2 b) {
  vec2 d = abs(p) - b;
  return length(max(d, vec2(0.0))) + min(max(d.x, d.y), 0.0);
}

float sdCapsule2D(vec2 p, vec2 a, vec2 b, float r) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-5), 0.0, 1.0);
  return length(pa - ba * h) - r;
}

float sdEllipseApprox(vec2 p, vec2 r) {
  vec2 q = p / max(r, vec2(0.01));
  return (length(q) - 1.0) * min(r.x, r.y);
}

void paintShape(inout PixOut o, float d, vec2 rel, vec2 rad, vec3 col, float em, float tag) {
  if (d <= 0.0) {
    vec2 n = clamp(rel / max(rad, vec2(0.5)), vec2(-0.92), vec2(0.92));
    float bevel = 0.86 + 0.14 * clamp(-n.x * 0.45 + n.y * 0.55 + 0.35, 0.0, 1.0);
    o.col = col * bevel;
    o.a   = 1.0;
    o.nxy = n;
    o.em  = em;
    o.tag = tag;
  }
}

void paintSeg(inout PixOut o, vec2 p, vec2 a, vec2 b, float r, vec3 col, float em, float tag) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-5), 0.0, 1.0);
  vec2 diff = pa - ba * h;
  float d = length(diff) - r;
  if (d <= 0.0) {
    vec2 n = clamp(diff / max(r, 0.5), vec2(-0.92), vec2(0.92));
    float bevel = 0.86 + 0.14 * clamp(-n.x * 0.4 + n.y * 0.6 + 0.3, 0.0, 1.0);
    o.col = col * bevel;
    o.a   = 1.0;
    o.nxy = n;
    o.em  = em;
    o.tag = tag;
  }
}
`;

export const SPRITE_BAKE_HERO_FS = `#version 300 es
precision highp float;
precision highp int;
${SPRITE_BAKE_HELPERS}

PixOut evalHero(vec2 p, int viewMode, int poseMode, int frameIdx) {
  PixOut o = emptyPix();

  vec3 steelDark = vec3(0.048, 0.088, 0.165);
  vec3 steelMid  = vec3(0.145, 0.240, 0.375);
  vec3 steelHi   = vec3(0.300, 0.420, 0.550);
  vec3 cobaltDk  = vec3(0.018, 0.052, 0.195);
  vec3 cobalt    = vec3(0.045, 0.140, 0.450);
  vec3 cobaltLin = vec3(0.040, 0.250, 0.420);
  vec3 goldDark  = vec3(0.280, 0.155, 0.025);
  vec3 gold      = vec3(0.680, 0.420, 0.068);
  vec3 ivory     = vec3(0.460, 0.440, 0.390);
  vec3 visorCyan = vec3(0.18, 0.92, 1.00);
  vec3 fireGlow  = vec3(1.00, 0.52, 0.08);

  bool isBack = (viewMode == 3 || viewMode == 4);
  bool isSide = (viewMode == 2);
  bool isFrontPure = (viewMode == 0);
  bool isBackPure  = (viewMode == 4);

  float turnX = isFrontPure ? 0.0 : (isBackPure ? 0.0 : (isSide ? 1.0 : 0.62));
  float frontSign = isBack ? -1.0 : 1.0;

  float phase = float(frameIdx) * (6.2831853 / 8.0);
  float stride = 0.0;
  float bob = 0.0;
  float lean = 0.0;
  float capeSway = 0.0;
  float crouch = 0.0;

  if (poseMode == 0) {
    stride = sin(phase);
    bob = abs(cos(phase)) * 2.1;
    lean = 2.0 * turnX;
    capeSway = sin(phase - 0.9) * 2.8 + 4.0 * turnX;
  } else if (poseMode == 1) {
    float ip = float(frameIdx) * (6.2831853 / 4.0);
    bob = sin(ip) * 0.75;
    capeSway = sin(ip) * 1.1 + 1.4 * turnX;
  } else if (poseMode == 2) {
    float t = float(frameIdx) / 2.0;
    lean = mix(-1.8, 3.4, t) * max(turnX, 0.5);
    stride = mix(-0.4, 0.75, t);
    bob = (frameIdx == 1) ? 1.2 : 0.0;
    capeSway = mix(1.0, 5.5, t);
  } else if (poseMode == 3) {
    float t = float(frameIdx) / 2.0;
    lean = mix(-1.2, 2.8, t);
    stride = 0.45;
    capeSway = 3.5 + t * 3.0;
  } else if (poseMode == 4) {
    if (frameIdx == 0)      { crouch = 2.5; bob = 2.0; capeSway = 2.0; }
    else if (frameIdx == 1) { crouch = 6.5; lean = 2.5; capeSway = 6.5; }
    else if (frameIdx == 2) { crouch = 5.5; lean = 3.0; capeSway = 8.0; }
    else                    { crouch = 1.8; lean = 1.0; capeSway = 4.0; }
  } else if (poseMode == 5) {
    lean = 4.8;
    stride = 0.9;
    bob = 2.2;
    capeSway = 8.5;
  }

  vec2 hip = vec2(lean * 0.35, 13.0 + bob - crouch * 0.55);
  vec2 chest = vec2(lean * 0.85, 22.0 + bob - crouch * 0.75);
  vec2 headC = vec2(lean * 1.15, 32.5 + bob - crouch * 0.85);

  if (!isBack) {
    vec2 cTop = chest + vec2(-3.2 * turnX, 2.5);
    vec2 cBot = vec2(cTop.x - 5.2 - capeSway * 0.85, 3.5 + bob * 0.4);
    float tCape = clamp((cTop.y - p.y) / max(cTop.y - cBot.y, 1.0), 0.0, 1.0);
    float capeMidX = mix(cTop.x, cBot.x, tCape) - sin(tCape * 3.14159) * (1.8 + capeSway * 0.25);
    float capeHalfW = mix(5.8 - 1.5 * turnX, 8.2, tCape);
    float hemCut = sin((p.x - capeMidX) * 0.95) * 1.4;
    if (p.y <= cTop.y && p.y >= cBot.y + hemCut && abs(p.x - capeMidX) < capeHalfW) {
      bool isHem = (p.y < cBot.y + hemCut + 1.8);
      bool isFold = (sin((p.x - capeMidX) * 1.15 + tCape * 2.2) > 0.42);
      vec3 cc = isHem ? gold : (isFold ? cobaltLin : cobaltDk);
      float ct = isHem ? 0.75 : 0.25;
      paintShape(o, -1.0, vec2(p.x - capeMidX, (p.y - cTop.y) * 0.25), vec2(capeHalfW, 8.0), cc, 0.0, ct);
    }
  }

  vec2 shCenter = chest + vec2(-7.8 * max(turnX, 0.75) - (isFrontPure ? 1.5 : 0.0), -2.0);
  if (isSide) shCenter = chest + vec2(-5.5, -1.5);
  if (!isBack && !isSide) {
    vec2 sp = p - shCenter;
    float shW = (sp.y < 0.0) ? max(0.0, 5.8 + sp.y * 0.56) : 5.8;
    float dSh = max(abs(sp.x) - shW, max(sp.y - 6.8, -8.5 - sp.y));
    if (dSh <= 0.0) {
      bool border = (abs(sp.x) > shW - 1.5 || sp.y > 5.3 || sp.y < -6.8);
      float sr = length(sp - vec2(0.0, -0.4));
      float sa = atan(sp.y + 0.4, sp.x);
      float sunRays = 0.5 + 0.5 * cos(sa * 8.0);
      bool emblem = (sr < 2.1) || (sr < 4.2 && sunRays > 0.72);
      vec3 sc = (border || emblem) ? gold : cobalt;
      paintShape(o, dSh, sp, vec2(6.0, 7.5), sc, 0.0, (border || emblem) ? 0.75 : 0.50);
    }
  }

  float legSep = isSide ? 1.2 : (3.6 - 1.4 * turnX);
  float sAmpX = (poseMode == 0) ? (5.2 * max(turnX, 0.35)) : (stride * 4.5);
  float sLiftL = max(0.0, -stride) * 2.8;
  float sLiftR = max(0.0,  stride) * 2.8;

  vec2 hipL  = hip + vec2(-legSep, 0.0);
  vec2 footL = vec2(hipL.x - stride * sAmpX, 1.5 + sLiftL);
  vec2 kneeL = mix(hipL, footL, 0.50) + vec2(1.6 * turnX, 0.5);

  vec2 hipR  = hip + vec2( legSep, 0.0);
  vec2 footR = vec2(hipR.x + stride * sAmpX, 1.5 + sLiftR);
  vec2 kneeR = mix(hipR, footR, 0.50) + vec2(1.6 * turnX, 0.5);

  paintSeg(o, p, hipL, kneeL, 2.5, steelDark, 0.0, 0.50);
  paintSeg(o, p, kneeL, footL, 2.4, steelDark * 1.15, 0.0, 0.50);
  paintShape(o, sdBox2D(p - (footL + vec2(0.8 * turnX, -0.4)), vec2(3.0, 1.6)), p - footL, vec2(3.2, 2.0), steelDark * 0.85, 0.0, 0.50);
  paintShape(o, sdEllipseApprox(p - kneeL, vec2(2.3, 1.8)), p - kneeL, vec2(2.4, 2.0), goldDark, 0.0, 0.75);

  paintSeg(o, p, hipR, kneeR, 2.6, steelMid, 0.0, 0.50);
  paintSeg(o, p, kneeR, footR, 2.5, steelMid * 1.10, 0.0, 0.50);
  paintShape(o, sdBox2D(p - (footR + vec2(1.0 * turnX, -0.4)), vec2(3.2, 1.7)), p - footR, vec2(3.4, 2.0), steelDark, 0.0, 0.50);
  paintShape(o, sdEllipseApprox(p - kneeR, vec2(2.4, 1.9)), p - kneeR, vec2(2.5, 2.0), gold, 0.0, 0.75);

  {
    vec2 tp = p - (hip + vec2(0.4 * turnX, 1.5));
    float tabW = isSide ? 4.4 : 6.4;
    float dTab = sdBox2D(tp, vec2(tabW, 4.2));
    if (dTab <= 0.0) {
      bool centerCloth = (abs(tp.x - 0.6 * turnX) < 2.6);
      bool goldHem = (tp.y < -2.6 || abs(tp.y - 3.2) < 1.1);
      vec3 tc = goldHem ? gold : (centerCloth ? ivory : cobalt);
      paintShape(o, dTab, tp, vec2(tabW, 4.5), tc, 0.0, goldHem ? 0.75 : 0.25);
    }
  }

  {
    vec2 cp = p - chest;
    float cw = isSide ? 5.2 : 7.4;
    float taper = mix(0.76, 1.08, clamp((cp.y + 5.5) / 11.0, 0.0, 1.0));
    float dTorso = sdBox2D(vec2(cp.x / taper, cp.y), vec2(cw, 6.2));
    if (dTorso <= 0.0) {
      bool belt = (cp.y < -4.2);
      bool collar = (cp.y > 4.6 && abs(cp.x) < 4.6);
      bool keel = (abs(cp.x - 0.8 * turnX) < 1.1 && cp.y > -3.5 && cp.y < 3.5);
      vec3 col = (belt || collar) ? gold : (keel ? steelHi : steelMid);
      if (!isBack && abs(cp.x - 0.8 * turnX) + abs(cp.y - 0.8) < 2.6) {
        col = gold;
      }
      paintShape(o, dTorso, cp, vec2(cw, 6.5), col, 0.0, (belt || collar) ? 0.75 : 0.50);
      if (!isBack) {
        float dGem = length(cp - vec2(0.8 * turnX, 0.8)) - 1.5;
        if (dGem <= 0.0) {
          paintShape(o, dGem, cp - vec2(0.8 * turnX, 0.8), vec2(1.5, 1.5), visorCyan, 0.90, 1.00);
        }
      }
    }
  }

  {
    float pOff = isSide ? 1.5 : 7.6;
    vec2 pL = chest + vec2(-pOff + 1.0 * turnX, 3.6);
    vec2 pR = chest + vec2( pOff - 0.6 * turnX, 3.9);

    if (!isSide) {
      float dPL = sdEllipseApprox(p - pL, vec2(4.4, 3.6));
      if (dPL <= 0.0) {
        bool rim = (p.y < pL.y - 1.4 || length((p - pL) / vec2(4.4, 3.6)) > 0.78);
        paintShape(o, dPL, p - pL, vec2(4.4, 3.6), rim ? gold : steelMid, 0.0, rim ? 0.75 : 0.50);
      }
    }
    float dPR = sdEllipseApprox(p - pR, vec2(4.9, 4.0));
    if (dPR <= 0.0) {
      bool rim = (p.y < pR.y - 1.6 || abs(p.y - pR.y + 0.2) < 0.75);
      paintShape(o, dPR, p - pR, vec2(4.9, 4.0), rim ? gold : steelHi, 0.0, rim ? 0.75 : 0.50);
    }
  }

  {
    vec2 shR = chest + vec2((isSide ? 1.5 : 7.0) - 0.5 * turnX, 1.8);
    vec2 hand = shR + vec2(4.5 * max(turnX, 0.45), -4.5);
    bool litGauntlet = false;
    vec3 gCol = visorCyan;
    if (poseMode == 2) {
      float t = float(frameIdx) / 2.0;
      hand = shR + mix(vec2(-2.0, 2.0), vec2(10.5, 1.5), t);
      litGauntlet = (frameIdx >= 1);
      gCol = fireGlow;
    } else if (poseMode == 3) {
      float t = float(frameIdx) / 2.0;
      hand = shR + vec2(mix(3.0, 10.0, t), mix(4.5, -2.5, t));
      litGauntlet = true;
      gCol = fireGlow;
    } else if (poseMode == 4) {
      hand = (frameIdx == 0) ? (shR + vec2(4.0, 8.5))
                             : (frameIdx <= 2 ? (hip + vec2(5.0, -7.5)) : (shR + vec2(7.0, 2.5)));
      litGauntlet = (frameIdx >= 1);
      gCol = fireGlow;
    } else {
      hand.y += stride * 1.6;
      litGauntlet = !isBack;
    }
    vec2 elbow = mix(shR, hand, 0.48) + vec2(0.0, -1.6);
    paintSeg(o, p, shR, elbow, 2.3, steelMid, 0.0, 0.50);
    paintSeg(o, p, elbow, hand, 2.5, litGauntlet ? mix(steelHi, gCol, 0.45) : steelHi, litGauntlet ? 0.45 : 0.0, 0.50);
    float dFist = length(p - hand) - 2.6;
    if (dFist <= 0.0) {
      paintShape(o, dFist, p - hand, vec2(2.6, 2.6), litGauntlet ? gCol : gold, litGauntlet ? 0.95 : 0.0, litGauntlet ? 1.00 : 0.75);
    }
  }

  {
    vec2 hp = p - headC;
    vec2 cp = hp - vec2(-0.5 * turnX, 2.2);
    float cr = length(cp);
    float ca = atan(cp.y, cp.x);
    if (cp.y > -1.0 && cr > 4.2 && cr < 12.2) {
      float spikeWave = pow(max(0.0, cos((ca - 1.5708) * 6.0)), 1.65);
      float outerR = 7.4 + 4.4 * spikeWave;
      if (cr <= outerR) {
        bool innerBand = (cr < 7.1);
        paintShape(o, cr - outerR, cp, vec2(10.0, 10.0), innerBand ? goldDark : gold, 0.18, 0.75);
      }
    }

    float dHead = sdEllipseApprox(hp, vec2(5.6, 6.0));
    if (dHead <= 0.0) {
      vec3 hCol = (hp.y > 2.2) ? steelHi : steelMid;
      paintShape(o, dHead, hp, vec2(5.8, 6.2), hCol, 0.0, 0.50);

      float vx = hp.x - 1.5 * turnX * frontSign;
      if (!isBack) {
        if (abs(hp.y - 1.8) < 1.0 && abs(vx) < 4.5) {
          paintShape(o, -1.0, hp, vec2(5.5, 5.5), gold, 0.0, 0.75);
        }
        bool visorH = (abs(hp.y - 0.1) < 1.35 && abs(vx) < 3.9);
        bool visorV = (abs(vx) < 0.95 && hp.y < 0.8 && hp.y > -4.2);
        if (visorH || visorV) {
          paintShape(o, -1.0, hp, vec2(4.0, 4.0), vec3(0.015, 0.028, 0.055), 0.0, 0.0);
        }
        if (abs(hp.y - 0.15) < 0.95 && abs(vx) < 3.3 && abs(vx) > 0.55) {
          paintShape(o, -1.0, vec2(vx, hp.y), vec2(3.5, 1.2), visorCyan, 1.00, 1.00);
        }
        if (abs(vx) < 0.65 && hp.y < 2.2 && hp.y > -2.8) {
          paintShape(o, -1.0, hp, vec2(3.0, 4.0), gold, 0.0, 0.75);
        }
      } else {
        if (abs(hp.x) < 1.1 && hp.y > -2.5) {
          paintShape(o, -1.0, hp, vec2(4.0, 5.0), gold, 0.0, 0.75);
        }
      }
    }
  }

  if (isBack) {
    vec2 cTop = chest + vec2(0.0, 4.5);
    vec2 cBot = vec2(cTop.x - capeSway * 0.75, 4.0 + bob * 0.4);
    float tCape = clamp((cTop.y - p.y) / max(cTop.y - cBot.y, 1.0), 0.0, 1.0);
    float capeMidX = mix(cTop.x, cBot.x, tCape) - sin(tCape * 3.14159) * (1.2 + capeSway * 0.20);
    float capeHalfW = mix(7.2, 10.2, tCape);
    float hemCut = sin((p.x - capeMidX) * 0.9) * 1.4;
    if (p.y <= cTop.y && p.y >= cBot.y + hemCut && abs(p.x - capeMidX) < capeHalfW) {
      bool isHem = (p.y < cBot.y + hemCut + 1.9);
      bool isFold = (sin((p.x - capeMidX) * 1.1 + tCape * 2.4) > 0.48);
      vec2 embP = p - vec2(capeMidX, mix(cTop.y, cBot.y, 0.48));
      float er = length(embP);
      bool sunEmb = (abs(er - 3.0) < 0.95) || (er < 4.8 && er > 2.2 && cos(atan(embP.y, embP.x) * 8.0) > 0.72);
      vec3 cc = (isHem || sunEmb) ? gold : (isFold ? cobaltLin : cobalt);
      paintShape(o, -1.0, vec2(p.x - capeMidX, (p.y - cTop.y) * 0.25), vec2(capeHalfW, 9.0), cc, 0.0, (isHem || sunEmb) ? 0.75 : 0.25);
    }
  }

  if (isSide) {
    vec2 sp = p - (chest + vec2(-2.2, -1.5));
    float shW = (sp.y < 0.0) ? max(0.0, 4.6 + sp.y * 0.45) : 4.6;
    float dSh = max(abs(sp.x) - shW, max(sp.y - 6.5, -8.2 - sp.y));
    if (dSh <= 0.0) {
      bool border = (abs(sp.x) > shW - 1.4 || sp.y > 5.0 || sp.y < -6.5);
      float sr = length(sp - vec2(0.0, -0.4));
      bool emblem = (sr < 2.2);
      paintShape(o, dSh, sp, vec2(5.0, 7.2), (border || emblem) ? gold : cobalt, 0.0, (border || emblem) ? 0.75 : 0.50);
    }
  }

  return o;
}

void main() {
  ivec2 coord = ivec2(gl_FragCoord.xy);
  ivec2 cell = coord / 64;
  ivec2 local = coord - cell * 64;
  vec2 p = vec2(float(local.x) - 32.0, float(local.y) - 8.0);
  if (abs(p.x) > 25.0 || p.y < -3.0 || p.y > 49.0) {
    outAlbedo = vec4(0.0);
    outNormal = vec4(0.5, 0.5, 0.0, 0.0);
    return;
  }
  int cx = cell.x;
  int cy = cell.y;
  PixOut cur = emptyPix();
  if (cy == 0) {
    if (cx < 8) cur = evalHero(p, 1, 0, cx);
    else        cur = evalHero(p, 2, 0, cx - 8);
  } else if (cy == 1) {
    if (cx < 8)       cur = evalHero(p, 3, 0, cx);
    else if (cx < 12) cur = evalHero(p, 1, 1, cx - 8);
    else              cur = evalHero(p, 3, 1, cx - 12);
  } else if (cy == 2) {
    if (cx < 3)       cur = evalHero(p, 1, 2, cx);
    else if (cx < 6)  cur = evalHero(p, 3, 2, cx - 3);
    else if (cx < 9)  cur = evalHero(p, 1, 3, cx - 6);
    else if (cx < 13) cur = evalHero(p, 1, 4, cx - 9);
    else              cur = evalHero(p, 1, 5, cx - 13);
  } else if (cy == 7) {
    if (cx < 8) cur = evalHero(p, 0, 0, cx);
    else        cur = evalHero(p, 4, 0, cx - 8);
  }
  outAlbedo = vec4(sqrt(clamp(cur.col, vec3(0.0), vec3(1.0))), cur.a);
  outNormal = vec4(cur.nxy * 0.5 + 0.5, clamp(cur.em, 0.0, 1.0), clamp(cur.tag, 0.0, 1.0));
}
`;

export const SPRITE_BAKE_LANCER_FS = `#version 300 es
precision highp float;
precision highp int;
${SPRITE_BAKE_HELPERS}

PixOut evalLancer(vec2 p, int variant, bool isBack, int frameIdx) {
  PixOut o = emptyPix();

  vec3 bronzeDk  = vec3(0.145, 0.095, 0.055);
  vec3 bronzeMid = vec3(0.360, 0.235, 0.120);
  vec3 bronzeHi  = vec3(0.540, 0.380, 0.195);
  vec3 ironDk    = vec3(0.055, 0.060, 0.075);
  vec3 ironMid   = vec3(0.155, 0.168, 0.195);
  vec3 ironHi    = vec3(0.275, 0.295, 0.330);
  vec3 crimsonDk = vec3(0.200, 0.012, 0.022);
  vec3 crimson   = vec3(0.620, 0.028, 0.042);
  vec3 ivory     = vec3(0.580, 0.530, 0.440);
  vec3 eyeRed    = vec3(1.00, 0.14, 0.08);

  vec3 plateDk  = (variant == 0) ? bronzeDk  : ((variant == 1) ? ironDk  : mix(bronzeDk, ironDk, 0.55));
  vec3 plateMid = (variant == 0) ? bronzeMid : ((variant == 1) ? ironMid : mix(bronzeMid, ironMid, 0.45));
  vec3 plateHi  = (variant == 0) ? bronzeHi  : ((variant == 1) ? ironHi  : mix(bronzeHi, ironHi, 0.45));

  float phase = float(frameIdx) * (6.2831853 / 8.0);
  float stride = sin(phase);
  float bob = abs(cos(phase)) * 2.0;
  float lean = 2.6;

  vec2 hip   = vec2(lean * 0.35, 11.5 + bob);
  vec2 chest = vec2(lean * 0.90, 20.0 + bob);
  vec2 headC = vec2(lean * 1.25, 29.2 + bob);

  if (variant == 2 && !isBack) {
    vec2 cTop = chest + vec2(-3.5, 2.5);
    float sway = 5.0 + sin(phase - 1.1) * 2.8;
    vec2 cBot = vec2(cTop.x - 5.5 - sway, 7.5 + bob * 0.5);
    float tc = clamp((cTop.y - p.y) / max(cTop.y - cBot.y, 1.0), 0.0, 1.0);
    float mx = mix(cTop.x, cBot.x, tc);
    float hw = mix(4.2, 6.2, tc);
    float tat = sin((p.x - mx) * 1.4) * 1.6;
    if (p.y <= cTop.y && p.y >= cBot.y + tat && abs(p.x - mx) < hw) {
      paintShape(o, -1.0, vec2(p.x - mx, 0.0), vec2(hw, 6.0), (p.y < cBot.y + 3.0) ? crimsonDk : crimson, 0.0, 0.25);
    }
  }

  if (variant == 0 && !isBack) {
    vec2 sc = chest + vec2(-7.0, -1.8);
    float dSc = sdEllipseApprox(p - sc, vec2(5.2, 6.2));
    if (dSc <= 0.0) {
      float nr = length((p - sc) / vec2(5.2, 6.2));
      bool rim = (nr > 0.74 || nr < 0.26);
      paintShape(o, dSc, p - sc, vec2(5.2, 6.2), rim ? bronzeHi : crimson, 0.0, 0.50);
    }
  }

  vec2 hipL  = hip + vec2(-2.6, 0.0);
  vec2 footL = vec2(hipL.x - stride * 5.6, 1.4 + max(0.0, -stride) * 3.0);
  vec2 kneeL = mix(hipL, footL, 0.50) + vec2(1.8, 0.6);

  vec2 hipR  = hip + vec2( 2.6, 0.0);
  vec2 footR = vec2(hipR.x + stride * 5.6, 1.4 + max(0.0,  stride) * 3.0);
  vec2 kneeR = mix(hipR, footR, 0.50) + vec2(1.8, 0.6);

  paintSeg(o, p, hipL, kneeL, 2.2, plateDk, 0.0, 0.50);
  paintSeg(o, p, kneeL, footL, 2.1, plateDk * 1.15, 0.0, 0.50);
  paintShape(o, sdBox2D(p - (footL + vec2(0.8, -0.3)), vec2(2.8, 1.4)), p - footL, vec2(2.8, 1.8), ironDk, 0.0, 0.50);

  paintSeg(o, p, hipR, kneeR, 2.3, plateMid, 0.0, 0.50);
  paintSeg(o, p, kneeR, footR, 2.2, plateMid * 1.1, 0.0, 0.50);
  paintShape(o, sdBox2D(p - (footR + vec2(1.0, -0.3)), vec2(2.9, 1.5)), p - footR, vec2(3.0, 1.8), ironDk, 0.0, 0.50);

  {
    float tabLen = (variant == 1) ? 5.6 : 3.6;
    vec2 tp = p - (hip + vec2(0.6, 0.8 - (variant == 1 ? 1.5 : 0.0)));
    float dTab = sdBox2D(tp, vec2(5.4, tabLen));
    if (dTab <= 0.0) {
      bool trim = (tp.y > tabLen - 1.3) || (variant == 1 && abs(tp.x) < 1.1 && tp.y < 1.5);
      paintShape(o, dTab, tp, vec2(5.5, tabLen), trim ? bronzeHi : crimson, 0.0, trim ? 0.50 : 0.25);
    }
  }

  {
    vec2 cp = p - chest;
    float taper = mix(0.72, 1.08, clamp((cp.y + 5.0) / 10.0, 0.0, 1.0));
    float dT = sdBox2D(vec2(cp.x / taper, cp.y), vec2(6.2, 5.4));
    if (dT <= 0.0) {
      bool sash = (cp.y < -3.6);
      bool tabChest = (variant == 1 && abs(cp.x - 0.6) < 2.6);
      vec3 tc = sash ? crimson : (tabChest ? crimson : plateMid);
      if (variant == 1 && !isBack && length(cp - vec2(0.8, 0.6)) < 1.6) tc = ivory;
      paintShape(o, dT, cp, vec2(6.5, 5.8), tc, 0.0, tabChest ? 0.25 : 0.50);
    }
  }

  {
    vec2 pL = chest + vec2(-6.0, 3.0);
    vec2 pR = chest + vec2( 5.6, 3.2);
    vec2 pRad = (variant == 2) ? vec2(3.8, 3.2) : vec2(3.4, 2.8);

    float dPL = sdEllipseApprox(p - pL, pRad);
    if (dPL <= 0.0) paintShape(o, dPL, p - pL, pRad, (variant == 0) ? crimson : plateMid, 0.0, 0.50);
    float dPR = sdEllipseApprox(p - pR, pRad);
    if (dPR <= 0.0) paintShape(o, dPR, p - pR, pRad, (variant == 0) ? crimson : plateHi, 0.0, 0.50);
    if (variant == 2) {
      paintSeg(o, p, pL + vec2(-1.5, 1.5), pL + vec2(-4.5, 4.8), 1.1, ironHi, 0.0, 0.50);
      paintSeg(o, p, pR + vec2( 1.5, 1.5), pR + vec2( 4.2, 4.8), 1.1, ironHi, 0.0, 0.50);
    }
  }

  {
    vec2 armSh = chest + vec2(4.2, 1.2);
    vec2 handF = chest + vec2(7.6, -2.6 + stride * 0.8);
    paintSeg(o, p, armSh, handF, 1.85, plateMid, 0.0, 0.50);
    paintShape(o, length(p - handF) - 1.9, p - handF, vec2(2.0, 2.0), ironDk, 0.0, 0.50);
  }

  {
    vec2 hp = p - headC;
    if (variant == 0) {
      vec2 crP = hp - vec2(-1.8, 4.4);
      float dCrest = sdEllipseApprox(crP, vec2(6.5, 3.6));
      if (dCrest <= 0.0 && hp.y > 1.5) {
        paintShape(o, dCrest, crP, vec2(6.5, 3.6), (crP.y > 1.0) ? crimson : crimsonDk, 0.0, 0.25);
      }
    } else if (variant == 2) {
      paintSeg(o, p, headC + vec2(-3.5, 2.5), headC + vec2(-7.0, 7.2), 1.35, ivory, 0.0, 0.50);
      paintSeg(o, p, headC + vec2( 3.2, 2.5), headC + vec2( 6.6, 7.0), 1.35, ivory, 0.0, 0.50);
    }

    vec2 hRad = (variant == 1) ? vec2(5.6, 6.2) : vec2(4.9, 5.2);
    float dH = sdEllipseApprox(hp, hRad);
    if (variant == 1) {
      float dPeak = sdCapsule2D(hp, vec2(-0.5, 2.5), vec2(-2.8, 6.8), 2.4);
      dH = min(dH, dPeak);
    }
    if (dH <= 0.0) {
      vec3 hc = (variant == 1) ? mix(ironDk, ironMid, clamp((hp.y + 4.0) / 9.0, 0.0, 1.0)) : plateHi;
      paintShape(o, dH, hp, hRad, hc, 0.0, (variant == 1) ? 0.25 : 0.50);
      if (!isBack) {
        float vx = hp.x - 1.4;
        bool visorH = (abs(hp.y - 0.1) < 1.45 && abs(vx) < 3.4);
        bool visorV = (abs(vx) < 0.85 && hp.y < 0.6 && hp.y > -3.8);
        if (visorH || visorV) paintShape(o, -1.0, hp, vec2(4.0, 4.0), vec3(0.015, 0.008, 0.012), 0.0, 0.0);
        if (abs(hp.y - 0.2) < 0.90 && abs(vx) < 2.9 && abs(vx) > 0.55) {
          paintShape(o, -1.0, vec2(vx, hp.y), vec2(3.0, 1.0), eyeRed, 1.00, 1.00);
        }
      }
    }
  }

  if (isBack) {
    if (variant == 2) {
      vec2 cTop = chest + vec2(0.0, 3.8);
      float sway = 2.0 + sin(phase) * 2.2;
      vec2 cBot = vec2(cTop.x - sway, 8.5 + bob * 0.4);
      float tc = clamp((cTop.y - p.y) / max(cTop.y - cBot.y, 1.0), 0.0, 1.0);
      float mx = mix(cTop.x, cBot.x, tc);
      float hw = mix(5.8, 7.6, tc);
      if (p.y <= cTop.y && p.y >= cBot.y && abs(p.x - mx) < hw) {
        paintShape(o, -1.0, vec2(p.x - mx, 0.0), vec2(hw, 6.0), crimson, 0.0, 0.25);
      }
    } else if (variant == 0) {
      vec2 sc = chest + vec2(-2.2, -0.5);
      float dSc = sdEllipseApprox(p - sc, vec2(5.2, 5.8));
      if (dSc <= 0.0) {
        float nr = length((p - sc) / vec2(5.2, 5.8));
        paintShape(o, dSc, p - sc, vec2(5.2, 5.8), (nr > 0.74 || nr < 0.24) ? bronzeHi : crimson, 0.0, 0.50);
      }
    }
  }

  return o;
}

void main() {
  ivec2 coord = ivec2(gl_FragCoord.xy);
  ivec2 cell = coord / 64;
  ivec2 local = coord - cell * 64;
  vec2 p = vec2(float(local.x) - 32.0, float(local.y) - 8.0);
  if (abs(p.x) > 25.0 || p.y < -3.0 || p.y > 49.0) {
    outAlbedo = vec4(0.0);
    outNormal = vec4(0.5, 0.5, 0.0, 0.0);
    return;
  }
  int variant = clamp(cell.y - 3, 0, 2);
  PixOut cur = evalLancer(p, variant, cell.x >= 8, cell.x & 7);
  outAlbedo = vec4(sqrt(clamp(cur.col, vec3(0.0), vec3(1.0))), cur.a);
  outNormal = vec4(cur.nxy * 0.5 + 0.5, clamp(cur.em, 0.0, 1.0), clamp(cur.tag, 0.0, 1.0));
}
`;

export const SPRITE_BAKE_HEART_FS = `#version 300 es
precision highp float;
precision highp int;
${SPRITE_BAKE_HELPERS}

PixOut evalHeartCell(vec2 p, int frameIdx) {
  PixOut o = emptyPix();
  vec2 q = p - vec2(0.0, 24.0);
  float spin = float(frameIdx) * (6.2831853 / 8.0);
  float squeezeX = 0.74 + 0.26 * abs(cos(spin));
  vec2 hq = vec2(abs(q.x) / squeezeX, q.y) / 14.5;
  hq.y += 0.30;
  float h = hq.x * hq.x + pow(hq.y - sqrt(max(hq.x, 0.0)) * 0.72, 2.0);

  if (h < 0.98 && h >= 0.72) {
    vec3 goldSet = vec3(0.76, 0.50, 0.08);
    vec2 gn = normalize(vec2(q.x, q.y) + vec2(1e-4));
    paintShape(o, h - 0.98, gn * 4.0, vec2(4.0, 4.0), goldSet, 0.35, 0.75);
  }

  if (h < 0.75) {
    float fAng = atan(q.y - 1.5, q.x) + spin;
    float sector = floor((fAng + 3.14159265) / (6.2831853 / 8.0));
    float fRad = length(q * vec2(1.0 / squeezeX, 1.0));
    bool tableFace = (fRad < 5.5 && q.y > -3.5 && q.y < 5.5);

    float secAng = (sector + 0.5) * (6.2831853 / 8.0) - 3.14159265;
    vec2 fn = tableFace ? vec2(-0.12, 0.25) : vec2(cos(secAng), sin(secAng)) * 0.72;
    float glint = pow(max(0.0, dot(normalize(vec3(fn, 0.7)), normalize(vec3(-0.55, 0.65, 0.52)))), 4.0);

    vec3 deepRuby   = vec3(0.32, 0.004, 0.032);
    vec3 brightRuby = vec3(0.92, 0.014, 0.095);
    vec3 ruby = mix(deepRuby, brightRuby, tableFace ? 0.85 : (0.35 + 0.65 * clamp(fn.y * 0.5 + 0.5, 0.0, 1.0)));
    ruby += vec3(1.0, 0.55, 0.68) * glint * 0.85;

    if (q.x < -1.0 && q.x > -7.0 && q.y > 2.0 && q.y < 7.5 && tableFace) {
      ruby = vec3(1.0, 0.88, 0.92);
    }

    o.col = ruby;
    o.a   = 1.0;
    o.nxy = fn;
    o.em  = tableFace ? 0.92 : (0.58 + 0.35 * glint);
    o.tag = 1.00;
  }

  vec2 clawL = vec2(-7.8 * squeezeX, -2.5);
  vec2 clawR = vec2( 7.8 * squeezeX, -2.5);
  vec2 clawB = vec2(0.0, -13.5);
  paintSeg(o, q, clawL + vec2(-2.2, -3.0), clawL + vec2(0.8, 2.2), 1.3, vec3(0.86, 0.62, 0.12), 0.30, 0.75);
  paintSeg(o, q, clawR + vec2( 2.2, -3.0), clawR + vec2(-0.8, 2.2), 1.3, vec3(0.86, 0.62, 0.12), 0.30, 0.75);
  paintShape(o, sdEllipseApprox(q - clawB, vec2(2.6, 2.0)), q - clawB, vec2(2.6, 2.0), vec3(0.86, 0.62, 0.12), 0.30, 0.75);
  return o;
}

PixOut evalBrazierCell(vec2 p) {
  PixOut o = emptyPix();
  vec3 stoneDk = vec3(0.09, 0.10, 0.11);
  vec3 stoneHi = vec3(0.22, 0.23, 0.24);
  vec3 ironDk  = vec3(0.045, 0.048, 0.055);
  vec3 ironMid = vec3(0.14, 0.145, 0.16);
  vec3 bronze  = vec3(0.45, 0.28, 0.09);

  paintShape(o, sdBox2D(p - vec2(0.0, 2.8), vec2(8.5, 2.8)), p - vec2(0.0, 2.8), vec2(8.5, 2.8), stoneDk, 0.0, 0.50);
  paintShape(o, sdBox2D(p - vec2(0.0, 6.2), vec2(6.5, 1.8)), p - vec2(0.0, 6.2), vec2(6.5, 1.8), stoneHi, 0.0, 0.50);
  paintSeg(o, p, vec2(-5.5, 5.5), vec2(-8.2, 12.0), 1.6, ironDk, 0.0, 0.50);
  paintSeg(o, p, vec2( 5.5, 5.5), vec2( 8.2, 12.0), 1.6, ironDk, 0.0, 0.50);
  float bowlD = sdEllipseApprox(p - vec2(0.0, 12.2), vec2(10.8, 5.0));
  if (bowlD <= 0.0 && p.y <= 14.5) {
    bool band = (abs(p.y - 12.8) < 1.15);
    paintShape(o, bowlD, p - vec2(0.0, 12.2), vec2(10.8, 5.0), band ? bronze : ironMid, 0.0, band ? 0.75 : 0.50);
  }
  float coalD = sdEllipseApprox(p - vec2(0.0, 14.2), vec2(8.2, 2.6));
  if (coalD <= 0.0) {
    float cr = length((p - vec2(0.0, 14.2)) / vec2(8.2, 2.6));
    vec3 cCol = mix(vec3(1.0, 0.85, 0.28), vec3(0.85, 0.20, 0.02), cr);
    paintShape(o, coalD, p - vec2(0.0, 14.2), vec2(8.2, 2.6), cCol, 0.95, 1.00);
  }
  return o;
}

PixOut evalTeslaPylonCell(vec2 p) {
  PixOut o = emptyPix();
  vec3 concrete = vec3(0.11, 0.125, 0.145);
  vec3 steelDk  = vec3(0.055, 0.068, 0.088);
  vec3 steelHi  = vec3(0.24, 0.28, 0.34);
  vec3 hazardY  = vec3(0.82, 0.60, 0.06);
  vec3 copper   = vec3(0.56, 0.26, 0.08);
  vec3 ceramic  = vec3(0.18, 0.36, 0.44);
  vec3 arcCyan  = vec3(0.28, 0.94, 1.00);

  float dBase = sdBox2D(p - vec2(0.0, 2.8), vec2(9.0, 2.8));
  if (dBase <= 0.0) {
    bool stripe = (p.y > 3.2 && mod(floor((p.x + 12.0) / 3.0), 2.0) < 0.5);
    paintShape(o, dBase, p - vec2(0.0, 2.8), vec2(9.0, 2.8), stripe ? hazardY : concrete, 0.0, 0.50);
  }
  paintShape(o, sdBox2D(p - vec2(0.0, 10.5), vec2(5.2, 5.2)), p - vec2(0.0, 10.5), vec2(5.2, 5.2), steelDk, 0.0, 0.50);
  for (int r = 0; r < 3; ++r) {
    float ry = 7.6 + float(r) * 3.0;
    paintShape(o, sdBox2D(p - vec2(0.0, ry), vec2(6.6, 0.95)), p - vec2(0.0, ry), vec2(6.6, 1.0), copper, 0.12, 0.75);
  }
  paintShape(o, sdBox2D(p - vec2(0.0, 21.0), vec2(2.4, 6.2)), p - vec2(0.0, 21.0), vec2(2.4, 6.2), steelHi, 0.0, 0.50);
  for (int k = 0; k < 3; ++k) {
    float iy = 17.5 + float(k) * 3.2;
    paintShape(o, sdEllipseApprox(p - vec2(0.0, iy), vec2(5.4, 1.25)), p - vec2(0.0, iy), vec2(5.4, 1.3), ceramic, 0.20, 0.50);
  }
  float dTop = sdEllipseApprox(p - vec2(0.0, 28.5), vec2(6.8, 3.2));
  if (dTop <= 0.0) {
    paintShape(o, dTop, p - vec2(0.0, 28.5), vec2(6.8, 3.2), steelHi, 0.25, 0.50);
  }
  float dCore = length(p - vec2(0.0, 29.0)) - 2.3;
  if (dCore <= 0.0) {
    paintShape(o, dCore, p - vec2(0.0, 29.0), vec2(2.3, 2.3), arcCyan, 1.00, 1.00);
  }
  return o;
}

void main() {
  ivec2 coord = ivec2(gl_FragCoord.xy);
  ivec2 cell = coord / 64;
  ivec2 local = coord - cell * 64;
  vec2 p = vec2(float(local.x) - 32.0, float(local.y) - 8.0);
  if (abs(p.x) > 25.0 || p.y < -3.0 || p.y > 49.0) {
    outAlbedo = vec4(0.0);
    outNormal = vec4(0.5, 0.5, 0.0, 0.0);
    return;
  }
  PixOut cur = emptyPix();
  if (cell.x < 8)       cur = evalHeartCell(p, cell.x);
  else if (cell.x == 8) cur = evalBrazierCell(p);
  else if (cell.x == 9) cur = evalTeslaPylonCell(p);
  outAlbedo = vec4(sqrt(clamp(cur.col, vec3(0.0), vec3(1.0))), cur.a);
  outNormal = vec4(cur.nxy * 0.5 + 0.5, clamp(cur.em, 0.0, 1.0), clamp(cur.tag, 0.0, 1.0));
}
`;

// Dedicated 1024x256 Mode B Robot Chicken + X-Ray Short-Circuit Atlas Baker (rows 0..2 = 3 variants, row 3 = X-ray)
export const SPRITE_BAKE_CHICKEN_FS = `#version 300 es
precision highp float;
precision highp int;
${SPRITE_BAKE_HELPERS}

PixOut evalRoboChicken(vec2 p, int variant, bool isBack, int frameIdx) {
  PixOut o = emptyPix();
  vec3 chromeDk  = vec3(0.11, 0.13, 0.16);
  vec3 chromeMid = vec3(0.32, 0.36, 0.42);
  vec3 chromeHi  = vec3(0.56, 0.61, 0.68);
  vec3 gunDk     = vec3(0.06, 0.07, 0.09);
  vec3 gunMid    = vec3(0.18, 0.21, 0.25);
  vec3 gunHi     = vec3(0.34, 0.38, 0.44);
  vec3 slateDk   = vec3(0.09, 0.105, 0.125);
  vec3 slateMid  = vec3(0.24, 0.27, 0.31);
  vec3 slateHi   = vec3(0.44, 0.48, 0.54);
  vec3 beakMetal = vec3(0.50, 0.55, 0.62);
  vec3 legSteel  = vec3(0.34, 0.38, 0.44);
  vec3 legDk     = vec3(0.14, 0.16, 0.20);
  vec3 rivetCol  = vec3(0.04, 0.05, 0.065);
  vec3 combRed   = vec3(1.00, 0.10, 0.16);
  vec3 elecCyan  = vec3(0.16, 0.92, 1.00);
  vec3 eyeGlow   = (variant == 1) ? vec3(0.20, 0.95, 1.00) : ((variant == 2) ? vec3(1.00, 0.55, 0.08) : vec3(1.00, 0.12, 0.16));

  vec3 hullDk  = (variant == 0) ? chromeDk  : ((variant == 1) ? gunDk  : slateDk);
  vec3 hullMid = (variant == 0) ? chromeMid : ((variant == 1) ? gunMid : slateMid);
  vec3 hullHi  = (variant == 0) ? chromeHi  : ((variant == 1) ? gunHi  : slateHi);

  float phase = float(frameIdx) * (6.2831853 / 8.0);
  float stride = sin(phase);
  float bob = abs(cos(phase)) * 2.2;
  float peck = cos(phase * 2.0) * 1.9;
  float wingFlap = sin(phase * 2.0) * 2.2;

  vec2 bodyC = vec2(-0.5, 16.5 + bob);
  vec2 headC = vec2(7.5 + peck, 25.8 + bob * 0.85);
  vec2 hipC  = vec2(-0.5, 10.5 + bob);

  // Reverse-jointed steel piston legs
  float liftL = max(0.0, -stride) * 3.4;
  float liftR = max(0.0,  stride) * 3.4;
  vec2 hipL  = hipC + vec2(-2.2, 0.0);
  vec2 footL = vec2(hipL.x - stride * 5.2, 1.6 + liftL);
  vec2 hockL = mix(hipL, footL, 0.45) + vec2(-2.4, 0.8);
  paintSeg(o, p, hipL, hockL, 1.5, legDk, 0.0, 0.50);
  paintSeg(o, p, hockL, footL, 1.35, legDk, 0.0, 0.50);
  paintSeg(o, p, footL, footL + vec2(3.6, -0.5), 1.0, legDk, 0.0, 0.50);

  vec2 hipR  = hipC + vec2(2.0, 0.0);
  vec2 footR = vec2(hipR.x + stride * 5.2, 1.6 + liftR);
  vec2 hockR = mix(hipR, footR, 0.45) + vec2(-2.4, 0.8);
  paintSeg(o, p, hipR, hockR, 1.65, legSteel, 0.0, 0.50);
  paintSeg(o, p, hockR, footR, 1.45, legSteel, 0.0, 0.50);
  paintShape(o, length(p - hockR) - 1.7, p - hockR, vec2(1.7, 1.7), chromeHi, 0.0, 0.50);
  paintSeg(o, p, footR, footR + vec2(4.0, -0.6), 1.05, legSteel, 0.0, 0.50);

  // Steel capacitor tail-fins
  vec2 tailRoot = bodyC + vec2(-8.0, 2.5);
  float wag = sin(phase) * 1.4;
  paintSeg(o, p, tailRoot, tailRoot + vec2(-6.5, 7.2 + wag), 1.6, hullDk, 0.0, 0.50);
  paintSeg(o, p, tailRoot, tailRoot + vec2(-8.2, 3.8 + wag * 0.7), 1.5, hullMid, 0.0, 0.50);
  paintSeg(o, p, tailRoot, tailRoot + vec2(-6.8, 0.4 + wag * 0.4), 1.4, hullHi, 0.0, 0.50);
  vec2 tTip = tailRoot + vec2(-6.5, 7.2 + wag);
  paintShape(o, length(p - tTip) - 1.55, p - tTip, vec2(1.6, 1.6), elecCyan, 1.00, 1.00);

  // Armored chassis + glowing core
  vec2 bp = p - bodyC;
  vec2 bRad = vec2(9.6, 7.8);
  float dBody = sdEllipseApprox(bp, bRad);
  if (dBody <= 0.0) {
    vec3 bc = (bp.y > 2.2) ? hullHi : ((bp.y < -3.2) ? hullDk : hullMid);
    if (abs(bp.y + 0.8) < 0.75 || abs(bp.x + 1.5) < 0.65) bc = rivetCol;
    if (variant == 1 && bp.y < -1.5 && bp.y > -4.6) {
      float hz = step(0.5, fract((bp.x + bp.y) * 0.28));
      bc = (hz > 0.5) ? vec3(0.56, 0.44, 0.08) : rivetCol;
    }
    paintShape(o, dBody, bp, bRad, bc, 0.0, 0.50);
    float dCore = length(bp - vec2(1.8, 0.4)) - 2.2;
    if (dCore <= 0.0) {
      paintShape(o, dCore, bp - vec2(1.8, 0.4), vec2(2.2, 2.2), elecCyan, 0.95, 1.00);
    }
  }

  // Mechanical wing plate
  vec2 wingC = bodyC + vec2(-1.4, 0.8 + wingFlap * 0.45);
  vec2 wp = p - wingC;
  float dWing = sdEllipseApprox(wp, vec2(5.2, 3.2));
  if (dWing <= 0.0) {
    bool rim = (abs(wp.y) > 2.2);
    paintShape(o, dWing, wp, vec2(5.2, 3.2), rim ? hullDk : hullHi, 0.0, 0.50);
  }

  // Neck piston & armored head
  paintSeg(o, p, bodyC + vec2(4.4, 3.6), headC + vec2(-1.0, -1.8), 3.3, hullMid, 0.0, 0.50);
  vec2 hp = p - headC;
  if (!isBack) {
    paintSeg(o, p, headC + vec2(3.8, 0.4), headC + vec2(9.6, -0.8), 1.35, beakMetal, 0.0, 0.50);
    paintShape(o, length(hp - vec2(4.4, -3.2)) - 1.4, hp - vec2(4.4, -3.2), vec2(1.4, 1.4), (variant == 1) ? elecCyan : combRed, 0.85, 1.00);
  }
  if (variant == 0) {
    paintShape(o, sdBox2D(hp - vec2(-1.8, 5.4), vec2(1.6, 2.0)), hp - vec2(-1.8, 5.4), vec2(1.8, 2.0), combRed, 1.00, 1.00);
    paintShape(o, sdBox2D(hp - vec2( 0.8, 6.2), vec2(1.7, 2.4)), hp - vec2( 0.8, 6.2), vec2(1.8, 2.4), combRed, 1.00, 1.00);
    paintShape(o, sdBox2D(hp - vec2( 3.0, 5.0), vec2(1.4, 1.8)), hp - vec2( 3.0, 5.0), vec2(1.5, 1.8), combRed, 1.00, 1.00);
  } else if (variant == 1) {
    paintSeg(o, hp, vec2(-2.2, 3.2), vec2(-3.8, 9.2), 1.35, elecCyan, 1.00, 1.00);
    paintSeg(o, hp, vec2( 0.4, 3.6), vec2( 0.4, 10.2), 1.45, elecCyan, 1.00, 1.00);
    paintSeg(o, hp, vec2( 2.8, 3.0), vec2( 4.0, 8.2), 1.25, elecCyan, 1.00, 1.00);
  } else {
    paintShape(o, sdBox2D(hp - vec2(0.4, 4.4), vec2(3.6, 1.2)), hp - vec2(0.4, 4.4), vec2(3.6, 1.2), hullDk, 0.0, 0.50);
    paintShape(o, sdEllipseApprox(hp - vec2(0.4, 6.4), vec2(3.1, 2.3)), hp - vec2(0.4, 6.4), vec2(3.1, 2.3), vec3(1.0, 0.58, 0.06), 1.00, 1.00);
  }

  vec2 antBase = headC + vec2(-3.2, 3.0);
  vec2 antTip  = headC + vec2(-6.5, 9.8 + sin(phase) * 0.8);
  paintSeg(o, p, antBase, antTip, 1.0, chromeHi, 0.0, 0.50);
  paintShape(o, length(p - antTip) - 1.85, p - antTip, vec2(1.9, 1.9), elecCyan, 1.00, 1.00);

  float dHead = sdEllipseApprox(hp, vec2(5.2, 4.9));
  if (dHead <= 0.0) {
    vec3 hc = (hp.y > 1.2) ? hullHi : hullMid;
    if (abs(hp.x + 1.2) < 0.65) hc = rivetCol;
    paintShape(o, dHead, hp, vec2(5.2, 4.9), hc, 0.0, 0.50);
    if (!isBack) {
      vec2 eyeP = hp - vec2(2.0, 0.6);
      float dVis = sdBox2D(eyeP, vec2(2.8, 1.75));
      if (dVis <= 0.0) paintShape(o, dVis, eyeP, vec2(2.8, 1.8), vec3(0.012, 0.018, 0.028), 0.0, 0.0);
      float dEye = sdBox2D(eyeP - vec2(0.5, 0.0), vec2(1.6, 0.95));
      if (dEye <= 0.0) paintShape(o, dEye, eyeP, vec2(1.6, 1.0), eyeGlow, 1.00, 1.00);
    }
  }

  if (isBack) {
    vec2 bpB = p - (bodyC + vec2(0.0, 1.0));
    float dPack = sdBox2D(bpB, vec2(4.4, 4.2));
    if (dPack <= 0.0) {
      bool glowCell = (abs(bpB.x) < 2.2 && abs(bpB.y) < 2.4);
      paintShape(o, dPack, bpB, vec2(4.4, 4.2), glowCell ? elecCyan : hullDk, glowCell ? 1.00 : 0.0, glowCell ? 1.00 : 0.50);
    }
  }
  return o;
}

PixOut evalRoboChickenXray(vec2 p, bool isBack, int frameIdx) {
  PixOut o = emptyPix();
  bool brightPhase = ((frameIdx & 1) == 0);
  float f = float(frameIdx);
  vec2 vib = vec2(((frameIdx & 1) == 0 ? 0.65 : -0.65), ((frameIdx & 2) == 0 ? 0.45 : -0.45));
  vec2 bodyC = vec2(-0.5, 17.5) + vib;
  vec2 headC = vec2(7.8, 27.2) + vib * 1.2;

  vec3 shellCol  = brightPhase ? vec3(0.46, 0.92, 1.00) : vec3(0.016, 0.028, 0.062);
  vec3 shellRim  = brightPhase ? vec3(0.95, 0.99, 1.00) : vec3(0.24, 0.92, 1.00);
  vec3 chipBody  = brightPhase ? vec3(0.012, 0.025, 0.055) : vec3(0.04, 0.24, 0.20);
  vec3 traceCol  = brightPhase ? vec3(0.015, 0.055, 0.130) : vec3(0.24, 0.98, 0.88);
  vec3 goldNode  = vec3(1.00, 0.86, 0.20);
  float shellEm  = brightPhase ? 0.52 : 0.14;
  float traceEm  = brightPhase ? 0.15 : 0.92;

  // Shocked stiff legs with glowing wire cores
  paintSeg(o, p, bodyC + vec2(-2.5, -5.5), vec2(-5.2, 2.2), 1.6, shellCol, shellEm, 1.00);
  paintSeg(o, p, bodyC + vec2( 2.2, -5.5), vec2( 4.8, 2.2), 1.6, shellCol, shellEm, 1.00);
  paintSeg(o, p, bodyC + vec2(-2.5, -5.5), vec2(-5.2, 2.2), 0.55, traceCol, traceEm, 1.00);
  paintSeg(o, p, bodyC + vec2( 2.2, -5.5), vec2( 4.8, 2.2), 0.55, traceCol, traceEm, 1.00);

  // Flared wing & tail
  vec2 wC = bodyC + vec2(-3.2, 4.8);
  float dWing = sdEllipseApprox(p - wC, vec2(5.4, 3.6));
  if (dWing <= 0.0) {
    bool rim = (length((p - wC) / vec2(5.4, 3.6)) > 0.78);
    paintShape(o, dWing, p - wC, vec2(5.4, 3.6), rim ? shellRim : shellCol, rim ? 1.00 : shellEm, 1.00);
  }
  vec2 tailRoot = bodyC + vec2(-8.0, 2.6);
  paintSeg(o, p, tailRoot, tailRoot + vec2(-6.8, 7.6), 1.5, shellRim, 1.00, 1.00);
  paintSeg(o, p, tailRoot, tailRoot + vec2(-8.4, 4.2), 1.3, shellCol, shellEm, 1.00);

  // Torso shell + internal CPU microchip + PCB traces
  vec2 bp = p - bodyC;
  vec2 bRad = vec2(9.8, 8.0);
  float dBody = sdEllipseApprox(bp, bRad);
  if (dBody <= 0.0) {
    bool rim = (length(bp / bRad) > 0.84);
    paintShape(o, dBody, bp, bRad, rim ? shellRim : shellCol, rim ? 1.00 : shellEm, 1.00);

    vec2 chipP = bp - vec2(0.4, 0.2);
    float dChip = sdBox2D(chipP, vec2(3.2, 2.8));
    if (dChip <= 0.0) {
      bool chipCore = (sdBox2D(chipP, vec2(1.4, 1.2)) <= 0.0);
      paintShape(o, dChip, chipP, vec2(3.2, 2.8), chipCore ? goldNode : chipBody, chipCore ? 0.92 : 0.10, 1.00);
    }
    paintSeg(o, chipP, vec2(-2.1, -5.2), vec2(-2.1, 5.2), 0.72, traceCol, traceEm, 1.00);
    paintSeg(o, chipP, vec2( 0.0, -5.2), vec2( 0.0, 5.2), 0.72, traceCol, traceEm, 1.00);
    paintSeg(o, chipP, vec2( 2.1, -5.2), vec2( 2.1, 5.2), 0.72, traceCol, traceEm, 1.00);
    paintSeg(o, bp, vec2(-2.8,  1.6), vec2(-7.8,  3.2), 0.80, traceCol, traceEm, 1.00);
    paintSeg(o, bp, vec2(-2.8, -1.6), vec2(-7.0, -2.8), 0.80, traceCol, traceEm, 1.00);
    paintSeg(o, bp, vec2( 3.6,  1.6), vec2( 7.8,  3.6), 0.80, traceCol, traceEm, 1.00);
    paintSeg(o, bp, vec2( 3.6, -1.4), vec2( 7.6, -1.8), 0.80, traceCol, traceEm, 1.00);
  }

  // Neck spine + shocked shrieking head + skull coil
  paintSeg(o, p, bodyC + vec2(4.6, 4.2), headC + vec2(-1.2, -2.2), 3.4, shellCol, shellEm, 1.00);
  paintSeg(o, p, bodyC + vec2(4.4, 4.0), headC + vec2(-0.8, -1.6), 0.85, traceCol, traceEm, 1.00);
  vec2 hp = p - headC;
  if (!isBack) {
    paintSeg(o, p, headC + vec2(4.2,  0.8), headC + vec2(10.2,  3.2), 1.05, shellRim, 1.00, 1.00);
    paintSeg(o, p, headC + vec2(4.2, -1.4), headC + vec2( 9.8, -3.6), 1.00, shellRim, 1.00, 1.00);
    vec2 spB = headC + vec2(7.6, -0.2 + sin(f * 2.5) * 0.9);
    paintShape(o, length(p - spB) - 1.2, p - spB, vec2(1.2, 1.2), goldNode, 0.92, 1.00);
  }
  paintSeg(o, hp, vec2(-1.8, 3.8), vec2(-3.2, 8.8), 1.15, shellRim, 1.00, 1.00);
  paintSeg(o, hp, vec2( 0.6, 4.0), vec2( 0.8, 9.6), 1.20, shellRim, 1.00, 1.00);
  paintSeg(o, hp, vec2( 2.8, 3.5), vec2( 4.4, 8.0), 1.10, shellRim, 1.00, 1.00);

  float dHead = sdEllipseApprox(hp, vec2(5.4, 5.0));
  if (dHead <= 0.0) {
    bool rim = (length(hp / vec2(5.4, 5.0)) > 0.80);
    paintShape(o, dHead, hp, vec2(5.4, 5.0), rim ? shellRim : shellCol, rim ? 1.00 : shellEm, 1.00);
    float dBrain = sdBox2D(hp - vec2(0.2, 0.4), vec2(2.2, 1.8));
    if (dBrain <= 0.0) {
      paintShape(o, dBrain, hp, vec2(2.2, 1.8), goldNode, 0.95, 1.00);
    }
  }
  return o;
}

void main() {
  ivec2 coord = ivec2(gl_FragCoord.xy);
  ivec2 cell = coord / 64;
  ivec2 local = coord - cell * 64;
  vec2 p = vec2(float(local.x) - 32.0, float(local.y) - 8.0);
  if (abs(p.x) > 25.0 || p.y < -3.0 || p.y > 49.0) {
    outAlbedo = vec4(0.0);
    outNormal = vec4(0.5, 0.5, 0.0, 0.0);
    return;
  }
  PixOut cur = emptyPix();
  bool isBack = (cell.x >= 8);
  int fr = cell.x & 7;
  if (cell.y < 3) cur = evalRoboChicken(p, cell.y, isBack, fr);
  else            cur = evalRoboChickenXray(p, isBack, fr);
  outAlbedo = vec4(sqrt(clamp(cur.col, vec3(0.0), vec3(1.0))), cur.a);
  outNormal = vec4(cur.nxy * 0.5 + 0.5, clamp(cur.em, 0.0, 1.0), clamp(cur.tag, 0.0, 1.0));
}
`;

// Dedicated 1024x256 Boss Atlas Baker: Band 0 (y=0..127) = IGNIS REX · Señor del Crisol
export const SPRITE_BAKE_BOSS_CLASSIC_FS = `#version 300 es
precision highp float;
precision highp int;
${SPRITE_BAKE_HELPERS}

PixOut evalBossClassic(vec2 p, int pose) {
  PixOut o = emptyPix();
  bool isTele = (pose == 4 || pose == 5);
  bool isAtk  = (pose == 6 || pose == 7);
  float f = float(pose & 3) * 1.5707963;
  float stride = isTele ? 0.0 : (isAtk ? 1.15 : sin(f));
  float bob    = isTele ? (2.5 + float(pose - 4) * 2.0) : (isAtk ? -2.5 : abs(cos(f)) * 2.8);
  float lean   = isTele ? -3.5 : (isAtk ? 7.5 : 1.5);

  vec3 obsDark  = vec3(0.065, 0.058, 0.078);
  vec3 obsPlate = vec3(0.165, 0.145, 0.185);
  vec3 crimCloak= vec3(0.540, 0.032, 0.052);
  vec3 crimDark = vec3(0.240, 0.014, 0.028);
  vec3 goldTrim = vec3(0.840, 0.560, 0.110);
  vec3 magmaHot = vec3(1.000, 0.520, 0.060);
  vec3 coreWhite= vec3(1.000, 0.940, 0.620);

  {
    float capeSway = sin(f + p.y * 0.08) * 3.2 - lean * 0.6;
    vec2 cp = p - vec2(-12.0 + capeSway * clamp((66.0 - p.y) / 60.0, 0.0, 1.0), 34.0 + bob * 0.5);
    float dCape = sdEllipseApprox(cp, vec2(22.0 + (62.0 - p.y) * 0.14, 34.0));
    if (p.y > 4.0 && p.y < 68.0 && dCape <= 0.0) {
      bool hem = (p.y < 10.5);
      bool fold = (sin(p.x * 0.35 + f) > 0.35);
      paintShape(o, dCape, cp, vec2(24.0, 34.0), hem ? goldTrim : (fold ? crimCloak : crimDark), hem ? 0.18 : 0.0, hem ? 0.75 : 0.25);
    }
  }

  float legSw = stride * 9.5;
  vec2 hipL = vec2(-10.0 + lean * 0.3, 28.0 + bob);
  vec2 hipR = vec2( 10.0 + lean * 0.3, 28.0 + bob);
  vec2 footL = vec2(-13.0 - legSw, max(2.0, -stride * 4.5));
  vec2 footR = vec2( 13.0 + legSw, max(2.0,  stride * 4.5));

  paintSeg(o, p, hipL, mix(hipL, footL, 0.52), 7.8, obsDark,  0.0, 0.50);
  paintSeg(o, p, mix(hipL, footL, 0.52), footL, 7.2, obsPlate, 0.0, 0.50);
  paintShape(o, sdBox2D(p - (footL + vec2(3.0, 2.0)), vec2(8.5, 4.5)), p - footL, vec2(8.5, 4.5), goldTrim, 0.08, 0.75);

  paintSeg(o, p, hipR, mix(hipR, footR, 0.52), 7.8, obsDark,  0.0, 0.50);
  paintSeg(o, p, mix(hipR, footR, 0.52), footR, 7.2, obsPlate, 0.0, 0.50);
  paintShape(o, sdBox2D(p - (footR + vec2(3.0, 2.0)), vec2(8.5, 4.5)), p - footR, vec2(8.5, 4.5), goldTrim, 0.08, 0.75);

  vec2 waistC = vec2(lean * 0.45, 34.0 + bob);
  paintShape(o, sdBox2D(p - (waistC + vec2(0.0, -5.0)), vec2(17.5, 8.0)), p - waistC, vec2(17.5, 8.0), crimDark, 0.0, 0.25);
  paintShape(o, sdBox2D(p - waistC, vec2(19.0, 3.8)), p - waistC, vec2(19.0, 3.8), goldTrim, 0.15, 0.75);

  vec2 torsoC = vec2(lean * 0.75, 53.0 + bob);
  float dTorso = sdEllipseApprox(p - torsoC, vec2(21.5, 19.5));
  paintShape(o, dTorso, p - torsoC, vec2(21.5, 19.5), obsPlate, 0.0, 0.50);
  paintSeg(o, p, torsoC + vec2(-15.0,  6.0), torsoC + vec2(15.0,  6.0), 2.2, goldTrim, 0.12, 0.75);
  paintSeg(o, p, torsoC + vec2(-12.0, -4.0), torsoC + vec2(12.0, -4.0), 2.0, goldTrim, 0.12, 0.75);
  vec2 coreC = torsoC + vec2(2.5, 1.5);
  float dCore = length(p - coreC);
  float coreEm = isTele ? 1.00 : 0.88;
  paintShape(o, dCore - 8.2, p - coreC, vec2(8.2, 8.2), goldTrim, 0.35, 0.75);
  paintShape(o, dCore - 6.0, p - coreC, vec2(6.0, 6.0), magmaHot, coreEm, 1.00);
  paintShape(o, dCore - 3.0, p - coreC, vec2(3.0, 3.0), coreWhite, 1.00, 1.00);

  vec2 shL = torsoC + vec2(-21.0, 11.0);
  vec2 shR = torsoC + vec2( 21.0, 11.0);
  paintShape(o, sdEllipseApprox(p - shL, vec2(12.5, 9.5)), p - shL, vec2(12.5, 9.5), obsPlate, 0.0, 0.50);
  paintShape(o, sdEllipseApprox(p - shL, vec2(12.8, 4.0)), p - shL, vec2(12.8, 4.0), goldTrim, 0.15, 0.75);
  paintSeg(o, p, shL + vec2(-6.0, 5.0), shL + vec2(-14.0, 17.0), 2.8, goldTrim, 0.25, 0.75);

  paintShape(o, sdEllipseApprox(p - shR, vec2(12.5, 9.5)), p - shR, vec2(12.5, 9.5), obsPlate, 0.0, 0.50);
  paintShape(o, sdEllipseApprox(p - shR, vec2(12.8, 4.0)), p - shR, vec2(12.8, 4.0), goldTrim, 0.15, 0.75);
  paintSeg(o, p, shR + vec2( 6.0, 5.0), shR + vec2( 14.0, 17.0), 2.8, goldTrim, 0.25, 0.75);

  vec2 headC = torsoC + vec2(2.0, 24.5);
  paintSeg(o, p, headC + vec2(-2.0, 11.0), headC + vec2(-18.0, 21.0 + sin(f) * 2.5), 5.2, crimCloak, 0.12, 0.25);
  paintSeg(o, p, headC + vec2(-12.0, 17.0), headC + vec2(-24.0, 12.0), 3.6, magmaHot, 0.65, 1.00);
  paintSeg(o, p, headC + vec2(-9.0, 6.0), headC + vec2(-22.0, 19.0), 3.4, obsDark, 0.0, 0.50);
  paintSeg(o, p, headC + vec2(-18.0, 15.0), headC + vec2(-24.0, 26.0), 2.4, goldTrim, 0.35, 0.75);
  paintSeg(o, p, headC + vec2( 9.0, 6.0), headC + vec2( 22.0, 19.0), 3.4, obsDark, 0.0, 0.50);
  paintSeg(o, p, headC + vec2( 18.0, 15.0), headC + vec2( 24.0, 26.0), 2.4, goldTrim, 0.35, 0.75);
  paintShape(o, sdEllipseApprox(p - headC, vec2(12.2, 13.0)), p - headC, vec2(12.2, 13.0), obsPlate, 0.0, 0.50);
  paintShape(o, sdBox2D(p - (headC + vec2(2.0, -3.5)), vec2(9.5, 6.5)), p - headC, vec2(9.5, 6.5), obsDark, 0.0, 0.50);
  paintSeg(o, p, headC + vec2(-10.5, 5.5), headC + vec2(10.5, 5.5), 2.2, goldTrim, 0.25, 0.75);
  paintSeg(o, p, headC + vec2(-2.0, 1.0), headC + vec2(9.5, 1.5), 2.0, magmaHot, 1.00, 1.00);
  paintSeg(o, p, headC + vec2( 0.0, 1.2), headC + vec2(7.5, 1.4), 1.0, coreWhite, 1.00, 1.00);

  vec2 handR = isTele ? (torsoC + vec2(16.0, 24.0))
             : (isAtk ? (torsoC + vec2(32.0, -2.0)) : (torsoC + vec2(24.0, -2.0 + sin(f) * 3.0)));
  paintSeg(o, p, shR, handR, 5.5, obsPlate, 0.0, 0.50);
  paintShape(o, length(p - handR) - 5.2, p - handR, vec2(5.2, 5.2), goldTrim, 0.12, 0.75);

  vec2 hDir = isTele ? normalize(vec2(0.25, 0.96))
            : (isAtk ? normalize(vec2(0.98, -0.15)) : normalize(vec2(0.68, 0.72)));
  vec2 hPerp = vec2(-hDir.y, hDir.x);
  paintSeg(o, p, handR - hDir * 30.0, handR + hDir * 44.0, 2.5, obsDark, 0.0, 0.50);
  paintSeg(o, p, handR + hDir * 24.0, handR + hDir * 30.0, 3.6, goldTrim, 0.25, 0.75);
  vec2 tipPos = handR + hDir * 54.0;
  paintSeg(o, p, handR + hDir * 30.0, tipPos, 4.4, magmaHot, 0.95, 1.00);
  paintSeg(o, p, handR + hDir * 34.0, tipPos, 2.0, coreWhite, 1.00, 1.00);
  vec2 axeC = handR + hDir * 36.0 + hPerp * 9.5;
  paintShape(o, sdEllipseApprox(p - axeC, vec2(9.0, 6.0)), p - axeC, vec2(9.0, 6.0), magmaHot, 0.90, 1.00);
  paintShape(o, sdEllipseApprox(p - (axeC - hPerp * 3.0), vec2(6.5, 3.5)), p - axeC, vec2(6.5, 3.5), goldTrim, 0.35, 0.75);
  return o;
}

void main() {
  ivec2 coord = ivec2(gl_FragCoord.xy);
  int pose = coord.x / 128;
  ivec2 local = ivec2(coord.x - pose * 128, coord.y);
  vec2 p = vec2(float(local.x) - 64.0, float(local.y) - 14.0);
  PixOut cur = evalBossClassic(p, pose);
  outAlbedo = vec4(sqrt(clamp(cur.col, vec3(0.0), vec3(1.0))), cur.a);
  outNormal = vec4(cur.nxy * 0.5 + 0.5, clamp(cur.em, 0.0, 1.0), clamp(cur.tag, 0.0, 1.0));
}
`;

// Dedicated 1024x256 Boss Atlas Baker: Band 1 (y=128..255) = VOLT-REX MK.IX · Mecha-Gallo Tesla
export const SPRITE_BAKE_BOSS_ELECTRO_FS = `#version 300 es
precision highp float;
precision highp int;
${SPRITE_BAKE_HELPERS}

PixOut evalBossElectro(vec2 p, int pose) {
  PixOut o = emptyPix();
  bool isTele = (pose == 4 || pose == 5);
  bool isAtk  = (pose == 6 || pose == 7);
  float f = float(pose & 3) * 1.5707963;
  float stride = isTele ? 0.0 : (isAtk ? 0.5 : sin(f));
  float bob    = isTele ? -3.0 : (isAtk ? 2.5 : abs(cos(f)) * 3.2);

  vec3 steelDk  = vec3(0.11, 0.14, 0.19);
  vec3 steelMd  = vec3(0.32, 0.37, 0.44);
  vec3 steelHi  = vec3(0.62, 0.68, 0.75);
  vec3 hazYel   = vec3(0.88, 0.64, 0.06);
  vec3 copperC  = vec3(0.74, 0.34, 0.10);
  vec3 cyanArc  = vec3(0.18, 0.92, 1.00);
  vec3 whiteArc = vec3(0.95, 0.99, 1.00);
  vec3 visorRed = vec3(1.00, 0.12, 0.16);

  vec2 bodyC = vec2(-2.0, 44.0 + bob);
  for (int t = 0; t < 3; ++t) {
    float ang = 2.45 + float(t) * 0.28 + (isTele ? 0.15 : 0.0);
    vec2 t0 = bodyC + vec2(-18.0, 4.0 + float(t) * 4.5);
    vec2 t1 = t0 + vec2(cos(ang) * 26.0, sin(ang) * 26.0);
    paintSeg(o, p, t0, t1, 4.2 - float(t) * 0.5, (t == 1) ? hazYel : steelMd, 0.0, 0.50);
    paintSeg(o, p, mix(t0, t1, 0.65), t1, 2.2, cyanArc, (isTele || isAtk) ? 0.95 : 0.55, 1.00);
  }

  float legSw = stride * 10.5;
  vec2 hipL = vec2(-11.0, 27.0 + bob);
  vec2 hipR = vec2(  9.0, 27.0 + bob);
  vec2 kneeL = vec2(-16.0 - legSw * 0.4, 15.0 + bob * 0.4);
  vec2 kneeR = vec2(  4.0 + legSw * 0.4, 15.0 + bob * 0.4);
  vec2 footL = vec2(-12.0 - legSw, max(2.0, -stride * 4.5));
  vec2 footR = vec2( 12.0 + legSw, max(2.0,  stride * 4.5));

  paintSeg(o, p, hipL, kneeL, 6.2, steelDk, 0.0, 0.50);
  paintSeg(o, p, kneeL, footL, 5.0, hazYel, 0.0, 0.75);
  paintSeg(o, p, footL + vec2(-7.0, 0.5), footL + vec2(11.0, 0.5), 3.2, steelHi, 0.0, 0.50);

  paintSeg(o, p, hipR, kneeR, 6.2, steelDk, 0.0, 0.50);
  paintSeg(o, p, kneeR, footR, 5.0, hazYel, 0.0, 0.75);
  paintSeg(o, p, footR + vec2(-7.0, 0.5), footR + vec2(11.0, 0.5), 3.2, steelHi, 0.0, 0.50);

  for (int side = -1; side <= 1; side += 2) {
    vec2 cBase = bodyC + vec2(float(side) * 24.0, 12.0);
    vec2 cTop  = cBase + vec2(float(side) * 7.0, 28.0);
    paintSeg(o, p, cBase, cTop, 5.2, copperC, 0.0, 0.50);
    for (int r = 0; r < 4; ++r) {
      vec2 rp = mix(cBase + vec2(0.0, 4.0), cTop - vec2(0.0, 4.0), float(r) / 3.0);
      paintShape(o, sdBox2D(p - rp, vec2(8.2, 2.0)), p - rp, vec2(8.2, 2.0), steelHi, 0.05, 0.50);
    }
    float orbR = (isTele || isAtk) ? 8.2 : 6.4;
    paintShape(o, length(p - cTop) - orbR, p - cTop, vec2(orbR, orbR), cyanArc, (isTele || isAtk) ? 1.00 : 0.80, 1.00);
    paintShape(o, length(p - cTop) - orbR * 0.50, p - cTop, vec2(orbR * 0.5, orbR * 0.5), whiteArc, 1.00, 1.00);
  }

  float dBody = sdEllipseApprox(p - bodyC, vec2(27.0, 22.0));
  paintShape(o, dBody, p - bodyC, vec2(27.0, 22.0), steelMd, 0.0, 0.50);
  vec2 bellyC = bodyC + vec2(6.0, -5.0);
  if (sdEllipseApprox(p - bellyC, vec2(17.5, 13.0)) <= 0.0) {
    float stripe = step(0.45, fract((p.x + p.y) * 0.14));
    paintShape(o, -1.0, p - bellyC, vec2(17.5, 13.0), (stripe > 0.5) ? hazYel : steelDk, 0.0, 0.75);
  }
  vec2 reactC = bodyC + vec2(10.0, 4.0);
  float dRe = length(p - reactC);
  paintShape(o, dRe - 9.0, p - reactC, vec2(9.0, 9.0), steelDk, 0.0, 0.50);
  paintShape(o, dRe - 6.8, p - reactC, vec2(6.8, 6.8), cyanArc, (isTele || isAtk) ? 1.00 : 0.85, 1.00);
  paintShape(o, dRe - 3.4, p - reactC, vec2(3.4, 3.4), whiteArc, 1.00, 1.00);

  vec2 wingC = bodyC + vec2(-8.0, 1.0 + (isTele ? 5.0 : sin(f) * 2.5));
  paintShape(o, sdEllipseApprox(p - wingC, vec2(15.5, 11.0)), p - wingC, vec2(15.5, 11.0), steelHi, 0.0, 0.50);
  paintSeg(o, p, wingC + vec2(-10.0, -2.0), wingC + vec2(10.0, 2.0), 2.2, cyanArc, 0.80, 1.00);

  vec2 headC = bodyC + vec2(15.0, 27.0 + (isAtk ? 2.5 : 0.0));
  paintSeg(o, p, bodyC + vec2(10.0, 14.0), headC + vec2(-3.0, -6.0), 9.5, steelDk, 0.0, 0.50);
  paintSeg(o, p, bodyC + vec2(11.0, 14.0), headC + vec2(-1.0, -5.0), 5.0, hazYel, 0.0, 0.75);

  paintSeg(o, p, headC + vec2(-6.0, 9.0), headC + vec2(-11.0, 22.0), 3.5, visorRed, 0.90, 1.00);
  paintSeg(o, p, headC + vec2( 0.0, 11.0), headC + vec2(  1.0, 25.0), 4.0, visorRed, 0.95, 1.00);
  paintSeg(o, p, headC + vec2( 6.0, 9.0), headC + vec2( 11.0, 20.0), 3.2, visorRed, 0.90, 1.00);
  paintShape(o, sdEllipseApprox(p - (headC + vec2(10.0, -10.5)), vec2(4.2, 5.5)), p - headC, vec2(4.2, 5.5), visorRed, 0.65, 1.00);
  paintShape(o, sdEllipseApprox(p - headC, vec2(13.5, 12.2)), p - headC, vec2(13.5, 12.2), steelHi, 0.0, 0.50);

  if (isTele || isAtk) {
    paintSeg(o, p, headC + vec2(11.0,  2.5), headC + vec2(27.0,  8.0), 3.2, hazYel, 0.15, 0.75);
    paintSeg(o, p, headC + vec2(11.0, -3.5), headC + vec2(26.0, -9.5), 2.8, hazYel, 0.15, 0.75);
    vec2 mouthC = headC + vec2(19.0, -0.5);
    paintShape(o, length(p - mouthC) - 5.2, p - mouthC, vec2(5.2, 5.2), cyanArc, 1.00, 1.00);
    paintShape(o, length(p - mouthC) - 2.6, p - mouthC, vec2(2.6, 2.6), whiteArc, 1.00, 1.00);
  } else {
    paintSeg(o, p, headC + vec2(11.0,  1.5), headC + vec2(27.0, -1.5), 3.6, hazYel, 0.10, 0.75);
    paintSeg(o, p, headC + vec2(11.0, -3.0), headC + vec2(23.0, -3.5), 2.4, copperC, 0.0, 0.50);
  }

  vec2 eyeC = headC + vec2(5.5, 2.5);
  paintShape(o, sdBox2D(p - eyeC, vec2(6.5, 3.2)), p - eyeC, vec2(6.5, 3.2), steelDk, 0.0, 0.50);
  paintSeg(o, p, eyeC + vec2(-4.5, 0.0), eyeC + vec2(5.0, 0.5), 2.1, visorRed, 1.00, 1.00);
  paintShape(o, length(p - (eyeC + vec2(2.5, 0.3))) - 1.5, p - eyeC, vec2(1.5, 1.5), whiteArc, 1.00, 1.00);
  return o;
}

void main() {
  ivec2 coord = ivec2(gl_FragCoord.xy);
  int pose = coord.x / 128;
  ivec2 local = ivec2(coord.x - pose * 128, coord.y - 128);
  vec2 p = vec2(float(local.x) - 64.0, float(local.y) - 14.0);
  PixOut cur = evalBossElectro(p, pose);
  outAlbedo = vec4(sqrt(clamp(cur.col, vec3(0.0), vec3(1.0))), cur.a);
  outNormal = vec4(cur.nxy * 0.5 + 0.5, clamp(cur.em, 0.0, 1.0), clamp(cur.tag, 0.0, 1.0));
}
`;

// Pass 2 of Sprite Bake: ultra-fast neighbor lookup for crisp dark pixel-art outline!
export const SPRITE_OUTLINE_FS = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D uRawAlbedo;
uniform int uIsChickenAtlas;
uniform int uCellSize;
out vec4 outAlbedo;

void main() {
  ivec2 coord = ivec2(gl_FragCoord.xy);
  vec4 cur = texelFetch(uRawAlbedo, coord, 0);
  if (cur.a >= 0.5) {
    outAlbedo = cur;
    return;
  }
  int cs = max(uCellSize, 64);
  ivec2 cell = coord / cs;
  ivec2 lo = cell * cs;
  ivec2 hi = lo + ivec2(cs - 1);
  bool nearSolid =
    (texelFetch(uRawAlbedo, clamp(coord + ivec2( 1,  0), lo, hi), 0).a > 0.5) ||
    (texelFetch(uRawAlbedo, clamp(coord + ivec2(-1,  0), lo, hi), 0).a > 0.5) ||
    (texelFetch(uRawAlbedo, clamp(coord + ivec2( 0,  1), lo, hi), 0).a > 0.5) ||
    (texelFetch(uRawAlbedo, clamp(coord + ivec2( 0, -1), lo, hi), 0).a > 0.5);
  if (!nearSolid && cs >= 128) {
    nearSolid =
      (texelFetch(uRawAlbedo, clamp(coord + ivec2( 1,  1), lo, hi), 0).a > 0.5) ||
      (texelFetch(uRawAlbedo, clamp(coord + ivec2(-1, -1), lo, hi), 0).a > 0.5);
  }
  if (nearSolid) {
    vec3 outCol = (uIsChickenAtlas == 2)
      ? ((cell.y == 0) ? vec3(0.018, 0.004, 0.008) : vec3(0.008, 0.014, 0.026))
      : ((uIsChickenAtlas == 1)
        ? ((cell.y == 3) ? vec3(0.012, 0.045, 0.080) : vec3(0.008, 0.012, 0.020))
        : ((cell.y >= 3 && cell.y <= 5) ? vec3(0.018, 0.004, 0.008)
           : ((cell.y == 6 && cell.x < 8) ? vec3(0.006, 0.003, 0.010) : vec3(0.008, 0.014, 0.026))));
    outAlbedo = vec4(sqrt(outCol), (cs >= 128) ? 0.98 : 0.96);
  } else {
    outAlbedo = vec4(0.0);
  }
}
`;

// ============================================================================
// 4. Fluid Velocity + Curl-Vorticity + Emitter Injection (240x135 RGBA8)
//    RG = vel / 84.0 + 0.5 (range [-42, +42])
// ============================================================================
export const FLUID_VEL_FS = `#version 300 es
precision highp float;
precision highp int;
in vec2 vUv;
out vec4 outVel;

uniform sampler2D uVelTex;
uniform sampler2D uSandTex;
uniform float uDt;
uniform float uTime;
uniform uint uFrame;
uniform int uGameMode;
uniform int uEmitterCount;
uniform vec4 uEmitPos[16];  // xy = prevPos, zw = pos
uniform vec4 uEmitMeta[16]; // xy = dir, z = radius, w = strength
uniform int uEmitKind[16];

${COMMON_GLSL}

const vec2 kFluidSize = vec2(240.0, 135.0);

vec2 decodeVel(vec2 rg) { return (rg - 0.5) * 84.0; }
vec2 encodeVel(vec2 v)  { return clamp(v / 84.0 + 0.5, 0.0, 1.0); }

void main() {
  vec2 arenaPos = vUv * vec2(kArenaW, kArenaH);
  float fluidScale = kFluidSize.x / kArenaW;
  float dtScale = clamp(uDt * 60.0, 0.2, 2.0);

  vec2 v0 = decodeVel(texture(uVelTex, vUv).rg);
  vec2 backUv = clamp(vUv - (v0 * uDt) / kFluidSize, vec2(0.002), vec2(0.998));
  vec2 vel = decodeVel(texture(uVelTex, backUv).rg);

  vec2 texel = 1.0 / kFluidSize;
  float vR = decodeVel(texture(uVelTex, clamp(vUv + vec2(texel.x, 0.0), 0.002, 0.998)).rg).y;
  float vL = decodeVel(texture(uVelTex, clamp(vUv - vec2(texel.x, 0.0), 0.002, 0.998)).rg).y;
  float uT = decodeVel(texture(uVelTex, clamp(vUv + vec2(0.0, texel.y), 0.002, 0.998)).rg).x;
  float uB = decodeVel(texture(uVelTex, clamp(vUv - vec2(0.0, texel.y), 0.002, 0.998)).rg).x;
  float curl = (vR - vL) - (uT - uB);
  vec2 swirl = vec2(-vel.y, vel.x);
  float sl = length(swirl);
  if (sl > 0.15) {
    vel += (swirl / sl) * clamp(curl * 0.45, -6.0, 6.0) * uDt * 8.0;
  }

  vel *= pow(0.32, uDt);

  // Gentle rolling diagonal breeze wafts stale combat smoke & ripples meadow grass cleanly!
  float gust = 0.5 + 0.5 * sin(arenaPos.x * 0.011 + arenaPos.y * 0.0055 - uTime * 1.15);
  float breeze = smoothstep(0.42, 0.92, gust);
  vec2 breezeDir = normalize(vec2(0.90, 0.30 + 0.22 * sin(uTime * 0.32 + arenaPos.y * 0.007)));
  vel += breezeDir * (0.14 * breeze * dtScale);

  if (uGameMode == 1) {
    vec2 dVent = arenaPos - vec2(220.0, 46.0);
    float dSqV = dot(dVent, dVent);
    if (dSqV < 24.0 * 24.0) {
      float g = exp(-dSqV / (2.0 * 10.0 * 10.0));
      vel += vec2(sin(uTime * 2.5) * 0.4, -0.85) * g * fluidScale * dtScale;
    }
    for (int bi = 0; bi < 6; ++bi) {
      vec2 dB = arenaPos - kBrazierPos[bi];
      float dSq = dot(dB, dB);
      if (dSq < 18.0 * 18.0) {
        float g = exp(-dSq / (2.0 * 7.5 * 7.5));
        vel += vec2(sin(uTime * 5.0 + float(bi)) * 0.6, -0.95) * g * fluidScale;
      }
    }
  } else {
    vec2 dFall = arenaPos - vec2(246.0, 72.0);
    float dFallSq = dot(dFall, dFall);
    if (dFallSq < 20.0 * 20.0) {
      float g = exp(-dFallSq / (2.0 * 8.5 * 8.5));
      vec2 rad = (dFallSq > 1.0) ? (dFall / sqrt(dFallSq)) : vec2(0.0, 1.0);
      vel += rad * (0.14 * dtScale) * g * fluidScale;
    }
    for (int bi = 0; bi < 6; ++bi) {
      vec2 dB = arenaPos - kBrazierPos[bi];
      float dSq = dot(dB, dB);
      if (dSq < 22.0 * 22.0) {
        float g = exp(-dSq / (2.0 * 9.0 * 9.0));
        vel += vec2(sin(uTime * 3.2 + float(bi)) * 0.5, -1.25) * g * fluidScale;
      }
    }
  }

  vec4 sc = texture(uSandTex, vUv);
  int smat = cellMat(sc);
  int sheat = cellHeat(sc);
  int sflg = cellFlags(sc);
  if (smat == MAT_SHORE && sflg == 1 && sheat > 22) {
    float h = float(sheat) / 255.0;
    float sw = (hashFloat(uvec3(uvec2(gl_FragCoord.xy), uFrame + 13u)) - 0.5) * 2.2;
    vel += vec2(sw * 1.15, -2.35) * h;
  } else if (smat == MAT_WATER && sheat > 64 && sflg != 3) {
    float h = float(sheat) / 255.0;
    float sw = (hashFloat(uvec3(uvec2(gl_FragCoord.xy), uFrame + 7u)) - 0.5) * 1.8;
    vel += vec2(sw * 0.65, -1.25) * h;
  }

  for (int i = 0; i < 16; ++i) {
    if (i >= uEmitterCount) break;
    vec2 prevP = uEmitPos[i].xy;
    vec2 curP  = uEmitPos[i].zw;
    vec2 eDir  = uEmitMeta[i].xy;
    float r    = max(uEmitMeta[i].z, 2.0);
    float str  = uEmitMeta[i].w;
    int kind   = uEmitKind[i];

    float d = sdSegment(arenaPos, prevP, curP);
    if (d > r * 2.6 && kind != EV_LOL_FLASH && kind != EV_FLASH_ORIGIN && kind != EV_FLASH_DEST) continue;

    float g = exp(-(d * d) / (2.0 * (r * 0.58) * (r * 0.58)));
    vec2 fromC = arenaPos - curP;
    float distC = length(fromC);
    vec2 radial = (distC > 1e-4) ? (fromC / distC) : eDir;

    if (kind == EV_FIREBALL_TRAIL || kind == EV_RICOCHET_TRAIL || kind == EV_WATER_TRAIL) {
      vec2 perp = vec2(-eDir.y, eDir.x);
      float lat = dot(fromC, perp) / max(r * 0.55, 1.0);
      float smoothSide = lat * exp(-lat * lat * 0.70);
      float swirl = sin(dot(arenaPos, eDir) * 0.22 - uTime * 14.0) * 0.50;
      float gTight = exp(-(d * d) / (2.0 * (r * 0.45) * (r * 0.45)));
      vel += (eDir * 13.0 + perp * (smoothSide * 3.6 + swirl * 2.2)) * gTight * str * fluidScale;
    } else if (kind == EV_FIREBALL_EXPLODE || kind == EV_PLAYER_HIT) {
      float turb = 0.50 + 0.85 * valueNoise(arenaPos * 0.095 + vec2(curP.x * 0.07, -curP.y * 0.07));
      float ring = exp(-pow((distC - r * 0.46) / (r * 0.32), 2.0)) * turb;
      vel += (radial * 28.0 * (g + ring * 0.65) + eDir * 22.0 * g) * str * fluidScale;
    } else if (kind == EV_CHAOS_EXPLOSION) {
      float ring = exp(-pow((distC - r * 0.62) / (r * 0.26), 2.0));
      float core = exp(-(distC * distC) / (2.0 * (r * 0.30) * (r * 0.30)));
      vec2 tang = vec2(-radial.y, radial.x);
      vel += (radial * 42.0 * (core + ring) + tang * 22.0 * ring) * str * fluidScale;
    } else if (kind == EV_REVIVE_EXPLOSION) {
      float ring = exp(-pow((distC - r * 0.58) / (r * 0.32), 2.0));
      vec2 tang = vec2(-radial.y, radial.x);
      vel += (radial * 44.0 * (g + ring) + tang * 22.0 * ring) * str * fluidScale;
    } else if (kind == EV_HEART_PICKUP || kind == EV_PICKUP_TREASURE || kind == EV_PICKUP_ATTACK ||
               kind == EV_PICKUP_CONTROL || kind == EV_PICKUP_TEMPO) {
      float ring = exp(-pow((distC - r * 0.55) / (r * 0.34), 2.0));
      vel += radial * 32.0 * (g + ring * 0.75) * str * fluidScale;
    } else if (kind == EV_NPC_DEATH || kind == EV_SHORT_CIRCUIT) {
      vel += (radial * 26.0 + eDir * 12.0) * g * str * fluidScale;
    } else if (kind == EV_RAIN_FALL) {
      if (distC < r * 1.15) {
        vel += vec2(-3.2, 1.4) * smoothstep(r * 1.15, r * 0.2, distC) * fluidScale;
      }
    } else if (kind == EV_WATER_EVAPORATE) {
      if (distC < r * 1.12 && evalWaterSdf(arenaPos) < 8.0) {
        float wFade = smoothstep(r * 1.12, r * 0.25, distC);
        vel += (radial * 20.0 + vec2(0.0, -16.0)) * wFade * fluidScale;
      }
    } else if (kind == EV_LOL_FLASH) {
      for (int k = 0; k < 2; ++k) {
        vec2 fpt = (k == 0) ? prevP : curP;
        vec2 fc = arenaPos - fpt;
        float fd = length(fc);
        if (fd < r * 1.45) {
          float fring = exp(-pow((fd - r * 0.38) / (r * 0.14), 2.0));
          vec2 frad = (fd > 1e-4) ? (fc / fd) : eDir;
          vel += frad * 24.0 * fring * str * fluidScale;
        }
      }
    } else if (kind == EV_FLASH_ORIGIN || kind == EV_FLASH_DEST) {
      vec2 fpt = (kind == EV_FLASH_ORIGIN) ? prevP : curP;
      vec2 fc = arenaPos - fpt;
      float fd = length(fc);
      if (fd < r * 2.2) {
        float fg = exp(-(fd * fd) / (2.0 * (r * 0.48) * (r * 0.48)));
        float fring = exp(-pow((fd - r * 0.55) / (r * 0.28), 2.0));
        vec2 frad = (fd > 1e-4) ? (fc / fd) : eDir;
        vec2 ftang = vec2(-frad.y, frad.x);
        vel += (frad * 30.0 * fring + ftang * 14.0 * fg) * str * fluidScale;
      }
    } else if (kind == EV_BOSS_SPAWN || kind == EV_BOSS_DEATH || kind == EV_CASTIGO_SMITE || kind == EV_BOSS_IMPACT) {
      float ring = exp(-pow((distC - r * 0.58) / (r * 0.30), 2.0));
      float softEdge = smoothstep(r * 2.4, r * 0.35, distC);
      vel += radial * 36.0 * (g + ring * 0.85) * softEdge * str * fluidScale;
    } else if (kind == EV_BOSS_SAFE_REVIVE) {
      float fd = length(arenaPos - curP);
      if (fd < r * 2.0) {
        float fring = exp(-pow((fd - r * 0.55) / (r * 0.28), 2.0));
        vec2 frad = (fd > 1e-4) ? ((arenaPos - curP) / fd) : eDir;
        vel += frad * 26.0 * fring * str * fluidScale;
      }
    } else if (kind == EV_FOOTSTEP) {
      vel += (eDir * 8.0 + radial * 9.5) * g * str * fluidScale;
    }
  }

  float spd = length(vel);
  if (spd > 42.0) vel *= (42.0 / spd);
  outVel = vec4(encodeVel(vel), 0.0, 1.0);
}
`;

// ============================================================================
// 5. Fluid Dye Advection + Smoke/Fire/Steam Injection (240x135 RGBA8)
// ============================================================================
export const FLUID_DYE_FS = `#version 300 es
precision highp float;
precision highp int;
in vec2 vUv;
out vec4 outDye;

uniform sampler2D uVelTex;
uniform sampler2D uDyeTex;
uniform sampler2D uSandTex;
uniform float uDt;
uniform float uTime;
uniform int uGameMode;
uniform int uEmitterCount;
uniform vec4 uEmitPos[16];
uniform vec4 uEmitMeta[16];
uniform int uEmitKind[16];

${COMMON_GLSL}

const vec2 kFluidSize = vec2(240.0, 135.0);

vec2 decodeVel(vec2 rg) { return (rg - 0.5) * 84.0; }

void main() {
  vec2 arenaPos = vUv * vec2(kArenaW, kArenaH);
  vec2 vel = decodeVel(texture(uVelTex, vUv).rg);
  vec2 backUv = clamp(vUv - (vel * uDt) / kFluidSize, vec2(0.002), vec2(0.998));
  vec4 dye = texture(uDyeTex, backUv) * 4.0;
  float dtS = clamp(uDt * 60.0, 0.2, 2.0);
  if (uGameMode == 1) {
    dye.rgb *= pow(0.10, uDt);
    dye.a   *= pow(0.32, uDt);
  } else {
    dye *= pow(0.22, uDt);
  }

  if (uGameMode == 1) {
    vec2 dVent = arenaPos - vec2(220.0, 46.0);
    float dSqV = dot(dVent, dVent);
    if (dSqV < 24.0 * 24.0) {
      float g = exp(-dSqV / (2.0 * 10.0 * 10.0));
      dye.rgb += vec3(0.08, 0.18, 0.28) * g * (0.04 * dtS);
      dye.a   += (0.03 * dtS) * g;
    }
    for (int bi = 0; bi < 6; ++bi) {
      vec2 dB = arenaPos - kBrazierPos[bi];
      float dSq = dot(dB, dB);
      if (dSq < 18.0 * 18.0) {
        float g = exp(-dSq / (2.0 * 7.5 * 7.5));
        float flick = 0.65 + 0.35 * sin(uTime * 18.0 + float(bi) * 2.7);
        dye.rgb += (((bi & 1) == 0) ? vec3(0.06, 0.26, 0.52) : vec3(0.28, 0.18, 0.04)) * g * flick * 0.18;
        dye.a   += 0.05 * g;
      }
    }
  } else {
    vec2 dFall = arenaPos - vec2(246.0, 72.0);
    float dFallSq = dot(dFall, dFall);
    if (dFallSq < 20.0 * 20.0) {
      float g = exp(-dFallSq / (2.0 * 8.5 * 8.5));
      dye.rgb += vec3(0.06, 0.16, 0.21) * g * (0.025 * dtS);
      dye.a   += (0.015 * dtS) * g;
    }
    for (int bi = 0; bi < 6; ++bi) {
      vec2 dB = arenaPos - kBrazierPos[bi];
      float dSq = dot(dB, dB);
      if (dSq < 22.0 * 22.0) {
        float g = exp(-dSq / (2.0 * 9.0 * 9.0));
        float flick = 0.75 + 0.25 * sin(uTime * 9.0 + float(bi) * 2.1);
        dye.rgb += vec3(0.32, 0.11, 0.02) * g * flick * 0.22;
        dye.a   += 0.14 * g;
      }
    }
  }

  vec4 sc = texture(uSandTex, vUv);
  int smat = cellMat(sc);
  int sheat = cellHeat(sc);
  int sflg = cellFlags(sc);
  if (smat == MAT_SHORE && sflg == 1 && sheat > 22) {
    float h = float(sheat) / 255.0;
    dye.rgb += vec3(0.54, 0.62, 0.68) * h * 0.42;
    dye.a   += 0.46 * h;
  } else if (smat == MAT_WATER && sheat > 64 && sflg != 3) {
    float h = float(sheat) / 255.0;
    dye.rgb += ((sflg == 2) ? vec3(0.10, 0.38, 0.58) : vec3(0.26, 0.34, 0.40)) * h * 0.25;
    dye.a   += 0.24 * h;
  }

  for (int i = 0; i < 16; ++i) {
    if (i >= uEmitterCount) break;
    vec2 prevP = uEmitPos[i].xy;
    vec2 curP  = uEmitPos[i].zw;
    float r    = max(uEmitMeta[i].z, 2.0);
    float str  = uEmitMeta[i].w;
    int kind   = uEmitKind[i];

    float d = sdSegment(arenaPos, prevP, curP);
    if (d > r * 2.6 && kind != EV_LOL_FLASH && kind != EV_FLASH_ORIGIN && kind != EV_FLASH_DEST) continue;

    float g = exp(-(d * d) / (2.0 * (r * 0.58) * (r * 0.58)));
    float distC = length(arenaPos - curP);

    if (kind == EV_FIREBALL_TRAIL) {
      float gTight = exp(-(d * d) / (2.0 * (r * 0.42) * (r * 0.42)));
      dye.rgb += vec3(1.85, 0.46, 0.07) * gTight * str;
      dye.a   += 0.72 * gTight * str;
    } else if (kind == EV_RICOCHET_TRAIL) {
      float gTight = exp(-(d * d) / (2.0 * (r * 0.45) * (r * 0.45)));
      dye.rgb += vec3(0.42, 1.85, 2.95) * gTight * str;
      dye.a   += 0.85 * gTight * str;
    } else if (kind == EV_WATER_TRAIL) {
      float gTight = exp(-(d * d) / (2.0 * (r * 0.45) * (r * 0.45)));
      dye.rgb += vec3(0.28, 1.35, 2.35) * gTight * str;
      dye.a   += 0.55 * gTight * str;
    } else if (kind == EV_FIREBALL_EXPLODE || kind == EV_PLAYER_HIT) {
      float turb = 0.50 + 0.85 * valueNoise(arenaPos * 0.095 + vec2(curP.x * 0.07, -curP.y * 0.07));
      float ring = exp(-pow((distC - r * 0.46) / (r * 0.32), 2.0)) * turb;
      dye.rgb += mix(vec3(2.3, 0.52, 0.07), vec3(2.2, 0.96, 0.18), turb * 0.45) * (g * 0.72 + ring * 0.42) * str;
      dye.a   += 1.25 * (g + ring * 0.50) * turb * str;
    } else if (kind == EV_CHAOS_EXPLOSION) {
      float ring = exp(-pow((distC - r * 0.62) / (r * 0.26), 2.0));
      float core = exp(-(distC * distC) / (2.0 * (r * 0.30) * (r * 0.30)));
      float turb = 0.38 + 0.92 * valueNoise(arenaPos * 0.048 + vec2(uTime * 0.7, -uTime * 0.5));
      float env = (core * 0.55 + ring * 0.90) * turb;
      dye.rgb += mix(vec3(2.4, 0.30, 0.06), vec3(2.6, 1.05, 0.16), core) * env * (str * 0.42);
      dye.a   += 1.45 * env * (str * 0.45);
    } else if (kind == EV_REVIVE_EXPLOSION) {
      float ring = exp(-pow((distC - r * 0.58) / (r * 0.32), 2.0));
      dye.rgb += mix(vec3(0.32, 1.65, 3.2), vec3(1.6, 2.3, 3.2), ring) * (g + ring * 0.90) * str;
      dye.a   += 2.8 * (g + ring * 0.85) * str;
    } else if (kind == EV_HEART_SPAWN) {
      float ring = exp(-pow((distC - r * 0.55) / (r * 0.32), 2.0));
      dye.rgb += vec3(1.9, 0.18, 0.45) * (g + ring * 0.5) * str * 0.40;
      dye.a   += 0.32 * g * str;
    } else if (kind == EV_HEART_PICKUP) {
      float ring = exp(-pow((distC - r * 0.58) / (r * 0.34), 2.0));
      dye.rgb += mix(vec3(2.8, 1.95, 0.36), vec3(2.6, 0.35, 0.72), ring) * (g + ring * 0.85) * str;
      dye.a   += 1.50 * (g + ring * 0.55) * str;
    } else if (kind == EV_PICKUP_TREASURE || kind == EV_PICKUP_ATTACK ||
               kind == EV_PICKUP_CONTROL || kind == EV_PICKUP_TEMPO) {
      float ring = exp(-pow((distC - r * 0.52) / (r * 0.32), 2.0));
      vec3 cIn = (kind == EV_PICKUP_TREASURE) ? vec3(2.45, 1.72, 0.24)
               : ((kind == EV_PICKUP_ATTACK)  ? vec3(2.40, 0.48, 0.10)
               : ((kind == EV_PICKUP_CONTROL) ? vec3(0.45, 1.95, 2.70) : vec3(0.32, 2.20, 1.15)));
      vec3 cOut = (kind == EV_PICKUP_TREASURE) ? vec3(0.72, 0.42, 0.08)
                : ((kind == EV_PICKUP_ATTACK)  ? vec3(0.24, 0.85, 1.15)
                : ((kind == EV_PICKUP_CONTROL) ? vec3(0.22, 0.52, 0.95) : vec3(0.88, 0.28, 1.45)));
      dye.rgb += mix(cIn, cOut, smoothstep(0.22, 0.88, distC / max(r, 1.0))) * (g + ring * 0.58) * str * 0.88;
      dye.a   += 1.25 * (g + ring * 0.55) * str;
    } else if (kind == EV_SHORT_CIRCUIT) {
      float turb = 0.55 + 0.75 * valueNoise(arenaPos * 0.12 + vec2(curP.y * 0.09, -curP.x * 0.07));
      float core = exp(-(distC * distC) / (2.0 * (r * 0.52) * (r * 0.52)));
      dye.rgb += vec3(0.16, 0.75, 1.45) * core * str * 0.42;
      dye.a   += 2.45 * core * turb * str;
    } else if (kind == EV_NPC_DEATH) {
      float turb = 0.48 + 0.88 * valueNoise(arenaPos * 0.09 + vec2(curP.y * 0.08, curP.x * 0.05));
      float ring = exp(-pow((distC - r * 0.52) / (r * 0.34), 2.0)) * turb;
      dye.rgb += mix(vec3(1.95, 0.34, 0.05), vec3(0.42, 0.16, 0.10), smoothstep(0.25, 0.90, distC / max(r, 1.0))) * (g + ring * 0.55) * str;
      dye.a   += 1.55 * (g + ring * 0.58) * turb * str;
    } else if (kind == EV_WATER_EVAPORATE) {
      if (distC < r * 1.12 && evalWaterSdf(arenaPos) < 8.0) {
        float wFade = smoothstep(r * 1.12, r * 0.25, distC);
        dye.rgb += vec3(1.15, 1.30, 1.40) * wFade * 1.45;
        dye.a   += 1.85 * wFade;
      }
    } else if (kind == EV_LOL_FLASH) {
      for (int k = 0; k < 2; ++k) {
        vec2 fpt = (k == 0) ? prevP : curP;
        float fd = length(arenaPos - fpt);
        if (fd < r * 1.45) {
          float fg = exp(-(fd * fd) / (2.0 * (r * 0.22) * (r * 0.22)));
          float fring = exp(-pow((fd - r * 0.38) / (r * 0.14), 2.0));
          dye.rgb += vec3(1.45, 1.25, 0.32) * (fg * 0.55 + fring * 0.35) * (str * 0.24);
          dye.a   += 0.42 * (fg + fring * 0.40);
        }
      }
    } else if (kind == EV_FLASH_ORIGIN || kind == EV_FLASH_DEST) {
      vec2 fpt = (kind == EV_FLASH_ORIGIN) ? prevP : curP;
      float fd = length(arenaPos - fpt);
      if (fd < r * 2.2) {
        float fg = exp(-(fd * fd) / (2.0 * (r * 0.48) * (r * 0.48)));
        float fring = exp(-pow((fd - r * 0.55) / (r * 0.28), 2.0));
        dye.rgb += vec3(2.2, 1.95, 0.32) * (fg + fring * 0.80) * str;
        dye.a   += 1.35 * (fg + fring * 0.55) * str;
      }
    } else if (kind == EV_BOSS_SPAWN || kind == EV_BOSS_IMPACT) {
      float ring = exp(-pow((distC - r * 0.56) / (r * 0.32), 2.0));
      float softEdge = smoothstep(r * 2.4, r * 0.35, distC);
      vec3 bCol = (uGameMode == 1) ? vec3(0.28, 1.45, 2.65) : vec3(2.25, 0.48, 0.10);
      float smokeScale = (uGameMode == 1) ? 0.08 : 0.72;
      dye.rgb += bCol * (g * 0.55 + ring * 0.75) * softEdge * str * 0.55;
      dye.a   += (g * 0.40 + ring * 0.50) * softEdge * str * smokeScale;
    } else if (kind == EV_CASTIGO_SMITE || kind == EV_BOSS_DEATH) {
      float ring = exp(-pow((distC - r * 0.62) / (r * 0.30), 2.0));
      float softEdge = smoothstep(r * 2.4, r * 0.35, distC);
      vec3 sCol = (uGameMode == 1) ? vec3(0.45, 1.85, 3.10) : vec3(2.65, 2.05, 0.45);
      float smokeScale = (uGameMode == 1) ? 0.10 : 0.85;
      dye.rgb += sCol * (g * 0.70 + ring * 0.90) * softEdge * str * 0.72;
      dye.a   += (g * 0.50 + ring * 0.65) * softEdge * str * smokeScale;
    } else if (kind == EV_BOSS_SAFE_REVIVE) {
      float fd = length(arenaPos - curP);
      if (fd < r * 2.0) {
        float fg = exp(-(fd * fd) / (2.0 * (r * 0.45) * (r * 0.45)));
        float fring = exp(-pow((fd - r * 0.55) / (r * 0.26), 2.0));
        dye.rgb += vec3(0.32, 1.65, 2.85) * (fg + fring * 0.75) * str * 0.55;
        dye.a   += 0.35 * (fg + fring * 0.45) * str;
      }
    } else if (kind == EV_FOOTSTEP) {
      dye.rgb += vec3(0.10, 0.09, 0.08) * g * str;
      dye.a   += 0.18 * g * str;
    }
  }

  float maxC = max(dye.r, max(dye.g, dye.b));
  if (maxC > 4.0) dye.rgb *= (4.0 / maxC);
  dye.a = min(dye.a, 4.0);
  outDye = clamp(dye * 0.25, 0.0, 1.0);
}
`;

// ============================================================================
// 6. Live Pixel-Sand CA (640x360 RGBA8 ping-pong)
//    - Clean Mode A Meadow: ZERO grass fire/scorch/dirt footprints! Water boils/evaporates & refills!
//    - Post-kill loose flecks drift visibly on the gentle breeze and vanish completely (~1.2-2.6s)
//    - Mode B: natural rainstorm puddles ("charquitos") + electrified cyan arcing + fast drying
// ============================================================================
export const SAND_CA_FS = `#version 300 es
precision highp float;
precision highp int;
in vec2 vUv;
out vec4 outSand;

uniform sampler2D uSandTex;
uniform sampler2D uGroundBaseTex;
uniform sampler2D uVelTex;
uniform ivec2 uSandDim;
uniform float uDt;
uniform float uTime;
uniform uint uFrame;
uniform int uGameMode;
uniform int uEmitterCount;
uniform vec4 uEmitPos[16];
uniform vec4 uEmitMeta[16];
uniform int uEmitKind[16];

${COMMON_GLSL}

bool isInert(int m)    { return (m == MAT_CLIFF || m == MAT_SKULL); }
bool isAnchored(int m) { return isInert(m) || m == MAT_WATER || m == MAT_STONE_TILE || m == MAT_RUNE || m == MAT_SHORE || m == MAT_BUSH || m == MAT_MOSS; }
bool isLoose(int m)    { return (m == MAT_EMBER || m == MAT_ASH || m == MAT_ARMOR_SHARD || m == MAT_AMBER); }

float organicBlastNormD(vec2 arenaPos, vec2 center, vec2 blastDir, float baseR) {
  vec2 rel = arenaPos - center;
  float dist = length(rel);
  if (dist < 0.5) return 0.0;
  vec2 dirToCell = rel / dist;
  float ang = atan(rel.y, rel.x);
  float seed = fract(sin(dot(floor(center * 0.5), vec2(12.9898, 78.233))) * 43758.5453) * 6.2831853;
  float dirLen = length(blastDir);
  vec2 bDir = (dirLen > 1e-3) ? (blastDir / dirLen) : vec2(cos(seed), sin(seed));
  float forward = dot(dirToCell, bDir);
  float lobes = 0.62
              + 0.34 * sin(ang * 3.0 + seed)
              + 0.25 * cos(ang * 5.0 - seed * 1.73)
              + 0.18 * sin(ang * 7.0 + seed * 2.91);
  float nJit = (valueNoise(arenaPos * 0.15 + vec2(seed * 7.3, seed * 3.1)) - 0.5) * 0.60;
  float dirStretch = 1.0 + max(forward, 0.0) * 0.68 - max(-forward, 0.0) * 0.24;
  float effR = max(baseR * 0.28, baseR * lobes * dirStretch + baseR * nJit);
  return dist / effR;
}

vec4 readCell(ivec2 c) {
  return texelFetch(uSandTex, clamp(c, ivec2(0), uSandDim - ivec2(1)), 0);
}

void main() {
  ivec2 coord = ivec2(gl_FragCoord.xy);
  vec2 arenaPos = (vec2(coord) + 0.5) / vec2(uSandDim) * vec2(kArenaW, kArenaH);
  vec4 cell = readCell(coord);

  int mat   = cellMat(cell);
  int heat  = cellHeat(cell);
  int shade = cellShade(cell);
  int aux6  = cellAux6(cell);
  int flags = cellFlags(cell);

  uint h = hash3(uvec3(uint(coord.x + 17), uint(coord.y + 31), uFrame * 73u + 19u));
  float rnd  = float(h & 0xFFFFu) / 65536.0;
  float rnd2 = float((h >> 16u) & 0xFFFFu) / 65536.0;
  float dtScale = clamp(uDt * 60.0, 0.20, 2.2);

  // --- 1. Emitters (clean ground: water & stone/runes react; grass NEVER burns or scars!) ---
  if (!isInert(mat) && uEmitterCount > 0) {
    for (int i = 0; i < 16; ++i) {
      if (i >= uEmitterCount) break;
      vec2 prevP = uEmitPos[i].xy;
      vec2 curP  = uEmitPos[i].zw;
      float r    = max(uEmitMeta[i].z, 2.0);
      int kind   = uEmitKind[i];

      float d = sdSegment(arenaPos, prevP, curP);
      if (d > r * 1.85 && kind != EV_LOL_FLASH && kind != EV_FLASH_ORIGIN && kind != EV_FLASH_DEST) continue;
      float normD = d / r;

      if (kind == EV_WATER_EVAPORATE) {
        if (mat == MAT_WATER && d < r * 1.02) {
          int nh = int(clamp(250.0 - (d / r) * 35.0, 200.0, 255.0));
          cell = packCell(MAT_SHORE, nh, shade, aux6, 1);
          break;
        }
        continue;
      }

      if (mat == MAT_RUNE) {
        if (kind != EV_FOOTSTEP && normD < 1.35) {
          int rf = (kind == EV_REVIVE_EXPLOSION || kind == EV_RICOCHET_TRAIL || kind == EV_SHORT_CIRCUIT) ? 2 : 1;
          cell = packCell(MAT_RUNE, 255, shade, aux6, rf);
          break;
        }
        continue;
      }

      if (kind == EV_FIREBALL_TRAIL) {
        float edgeN = valueNoise(arenaPos * 0.18 + vec2(3.1, 7.7));
        float trailR = 0.44 + 0.24 * edgeN;
        if (normD < trailR) {
          if (mat == MAT_WATER) {
            cell = packCell(MAT_WATER, 225, shade, aux6, 1); break;
          } else if (mat == MAT_STONE_TILE) {
            cell = packCell(MAT_STONE_TILE, int(clamp((1.0 - normD / trailR) * 195.0, 55.0, 205.0)), shade, aux6, 1); break;
          }
        }
      } else if (kind == EV_FIREBALL_EXPLODE || kind == EV_PLAYER_HIT || kind == EV_CHAOS_EXPLOSION) {
        float splatD = (kind == EV_CHAOS_EXPLOSION)
          ? normD
          : organicBlastNormD(arenaPos, curP, uEmitMeta[i].xy, r * 1.08);
        if (splatD < 1.15) {
          float falloff = clamp(1.0 - splatD * 0.84, 0.0, 1.0);
          if (mat == MAT_WATER) {
            cell = (kind == EV_CHAOS_EXPLOSION && normD < 1.05) ? packCell(MAT_SHORE, 250, shade, aux6, 1)
                                                                : packCell(MAT_WATER, 250, shade, aux6, 1);
            break;
          } else if (mat == MAT_STONE_TILE) {
            cell = packCell(MAT_STONE_TILE, int(clamp(falloff * 245.0, 60.0, 250.0)), shade, aux6, 1); break;
          }
        }
      } else if (kind == EV_REVIVE_EXPLOSION || kind == EV_RICOCHET_TRAIL) {
        if (normD < 1.10) {
          if (mat == MAT_WATER) {
            cell = packCell(MAT_WATER, 255, shade, aux6, 2); break;
          } else if (mat == MAT_STONE_TILE) {
            cell = packCell(MAT_STONE_TILE, 225, shade, aux6, 2); break;
          }
        }
      } else if (kind == EV_HEART_PICKUP || kind == EV_PICKUP_TREASURE || kind == EV_PICKUP_ATTACK ||
                 kind == EV_PICKUP_CONTROL || kind == EV_PICKUP_TEMPO) {
        if (normD < 1.0 && normD > 0.25) {
          int wFlag = (kind == EV_PICKUP_CONTROL || kind == EV_PICKUP_ATTACK) ? 2 : 1;
          if (mat == MAT_WATER) {
            cell = packCell(MAT_WATER, 235, shade, aux6, wFlag); break;
          } else if (mat == MAT_STONE_TILE) {
            cell = packCell(MAT_STONE_TILE, 210, shade, aux6, wFlag); break;
          }
        }
      } else if (kind == EV_NPC_DEATH) {
        // Clean meadow: ONLY light wind-swept ash & armor flecks (zero fire, zero black scorch!)
        vec2 bDir = uEmitMeta[i].xy;
        vec2 blastCenter = curP + bDir * (r * 0.24);
        float splatD = organicBlastNormD(arenaPos, blastCenter, bDir, r * 1.18);
        if (splatD < 1.12 && mat != MAT_WATER && mat != MAT_RUNE && mat != MAT_BUSH) {
          float falloff = clamp(1.0 - splatD * 0.84, 0.0, 1.0);
          float grainMask = valueNoise(arenaPos * 0.34 + curP * 0.17);
          if (rnd < 0.22 * falloff && grainMask > 0.38) {
            cell = packCell(MAT_ASH, 0, int(68.0 + 108.0 * rnd), aux6, 0); break;
          } else if (rnd < 0.35 * falloff && grainMask > 0.54) {
            int isCrimson = (rnd < 0.55 * falloff) ? 60 : 10;
            cell = packCell(MAT_ARMOR_SHARD, int(24.0 + 28.0 * rnd), int(125.0 + 105.0 * rnd), isCrimson, 0); break;
          }
        }
      } else if (kind == EV_RAIN_FALL) {
        float pLarge = fbm(arenaPos * 0.028 + vec2(3.7, 8.1));
        float pMed   = valueNoise(arenaPos * 0.082 + vec2(11.4, 2.3));
        float pField = pLarge * 0.68 + pMed * 0.32;
        float edgeFade = smoothstep(1.06, 0.32, normD);
        float puddleThresh = mix(0.74, 0.56, edgeFade);
        if (pField > puddleThresh) {
          float depth01 = clamp((pField - puddleThresh) / 0.28, 0.0, 1.0) * edgeFade;
          int targetHeat = int(clamp(140.0 + depth01 * 108.0, 128.0, 248.0));
          int depthAux   = int(clamp(10.0 + depth01 * 42.0, 8.0, 54.0));
          if (mat == MAT_WATER) {
            int nextFlg = (flags == 2) ? 2 : 3;
            cell = packCell(MAT_WATER, max(heat, targetHeat), shade, max(aux6, depthAux), nextFlg); break;
          } else if (rnd < (0.28 + 0.45 * depth01)) {
            cell = packCell(MAT_WATER, targetHeat, shade, depthAux, 3); break;
          }
        }
      } else if (kind == EV_WATER_TRAIL) {
        float edgeN = valueNoise(arenaPos * 0.22 + vec2(3.1, 7.7));
        float trailR = 0.44 + 0.24 * edgeN;
        if (normD < trailR && mat != MAT_RUNE && edgeN > 0.46 && rnd < 0.34) {
          cell = packCell(MAT_WATER, int(125.0 + 45.0 * edgeN), shade, int(14.0 + 18.0 * edgeN), 3); break;
        }
      } else if (kind == EV_SHORT_CIRCUIT) {
        float splatD = organicBlastNormD(arenaPos, curP, uEmitMeta[i].xy, r * 1.16);
        if (splatD < 1.18) {
          float falloff = clamp(1.0 - splatD * 0.80, 0.0, 1.0);
          if (mat == MAT_WATER) {
            cell = packCell(MAT_WATER, 255, shade, aux6, 2); break;
          }
          float grainMask = valueNoise(arenaPos * 0.34 + curP * 0.17);
          if (splatD < 0.42 && rnd < 0.52 * falloff + 0.10) {
            cell = packCell(MAT_SCORCH, int(85.0 * falloff), int(18.0 + 26.0 * rnd), aux6, 0); break;
          } else if (rnd < 0.36 * falloff && grainMask > 0.34) {
            cell = packCell(MAT_ASH, 0, int(26.0 + 55.0 * rnd), aux6, 0); break;
          } else if (rnd < 0.48 * falloff && grainMask > 0.52) {
            int isAccent = (rnd < 0.65 * falloff) ? 60 : 10;
            cell = packCell(MAT_ARMOR_SHARD, int(24.0 + 30.0 * rnd), int(135.0 + 100.0 * rnd), isAccent, 0); break;
          }
        }
      } else if (kind == EV_LOL_FLASH) {
        float fd = min(length(arenaPos - prevP), length(arenaPos - curP));
        if (fd < r * 0.88) {
          if (mat == MAT_WATER) { cell = packCell(MAT_WATER, 225, shade, aux6, 1); break; }
          if (mat == MAT_STONE_TILE) { cell = packCell(MAT_STONE_TILE, 210, shade, aux6, 1); break; }
        }
      } else if (kind == EV_FLASH_ORIGIN || kind == EV_FLASH_DEST) {
        vec2 fp = (kind == EV_FLASH_ORIGIN) ? prevP : curP;
        float fd = length(arenaPos - fp);
        if (fd < r * 0.92 && abs(fd - r * 0.55) < r * 0.34) {
          if (mat == MAT_WATER) { cell = packCell(MAT_WATER, 240, shade, aux6, 1); break; }
          if (mat == MAT_STONE_TILE) { cell = packCell(MAT_STONE_TILE, 215, shade, aux6, 1); break; }
        }
      }
    }
  }

  mat   = cellMat(cell);
  heat  = cellHeat(cell);
  shade = cellShade(cell);
  aux6  = cellAux6(cell);
  flags = cellFlags(cell);

  // --- 2. Neighborhood scan ---
  vec4 nW  = readCell(coord + ivec2(-1,  0));
  vec4 nE  = readCell(coord + ivec2( 1,  0));
  vec4 nN  = readCell(coord + ivec2( 0, -1));
  vec4 nS  = readCell(coord + ivec2( 0,  1));
  vec4 nNW = readCell(coord + ivec2(-1, -1));

  int mW = cellMat(nW), mE = cellMat(nE), mN = cellMat(nN), mS = cellMat(nS), mNW = cellMat(nNW);
  bool touchesWater = (mW == MAT_WATER || mE == MAT_WATER || mN == MAT_WATER || mS == MAT_WATER);

  int maxElecHeat = 0;
  if (mW == MAT_WATER && cellFlags(nW) == 2) maxElecHeat = max(maxElecHeat, cellHeat(nW));
  if (mE == MAT_WATER && cellFlags(nE) == 2) maxElecHeat = max(maxElecHeat, cellHeat(nE));
  if (mN == MAT_WATER && cellFlags(nN) == 2) maxElecHeat = max(maxElecHeat, cellHeat(nN));
  if (mS == MAT_WATER && cellFlags(nS) == 2) maxElecHeat = max(maxElecHeat, cellHeat(nS));

  // --- 3. Cell Evolution (ZERO fire spread onto flora!) ---
  if (mat == MAT_FIRE) {
    int cool = int(max(1.0, (4.2 + 5.2 * rnd) * dtScale));
    cell = (touchesWater || heat <= cool) ? packCell(MAT_ASH, 0, int(58.0 + 55.0 * rnd), aux6, 0)
                                          : packCell(MAT_FIRE, heat - cool, shade, aux6, flags);
  } else if (mat == MAT_EMBER) {
    int cool = int(max(1.0, (3.6 + 4.4 * rnd) * dtScale));
    cell = (touchesWater || heat <= cool) ? packCell(MAT_ASH, 0, int(52.0 + 50.0 * rnd), aux6, 0)
                                          : packCell(MAT_EMBER, heat - cool, shade, aux6, flags);
  } else if (mat == MAT_WATER) {
    if (maxElecHeat > 28 && heat < maxElecHeat - 10) {
      cell = packCell(MAT_WATER, maxElecHeat - 10, shade, aux6, 2);
    } else if (flags == 2) {
      int cool = int(max(1.0, 9.0 * dtScale));
      if (heat <= cool) {
        cell = (uGameMode == 1) ? packCell(MAT_WATER, 95, shade, aux6, 3) : packCell(MAT_WATER, 0, shade, aux6, 0);
      } else {
        cell = packCell(MAT_WATER, heat - cool, shade, aux6, 2);
      }
    } else if (flags == 3) {
      int cool = int(max(1.0, 2.65 * dtScale));
      int nh = max(0, heat - cool);
      cell = packCell(MAT_WATER, nh, shade, aux6, 3);
    } else {
      int cool = int(max(1.0, 3.2 * dtScale));
      int nh = max(0, heat - cool);
      cell = packCell(MAT_WATER, nh, shade, aux6, (nh > 24) ? flags : 0);
    }
  } else if (mat == MAT_SHORE && flags == 1 && heat > 0) {
    int cool = int(max(1.0, 3.6 * dtScale));
    int nh = max(0, heat - cool);
    cell = packCell(MAT_SHORE, nh, shade, aux6, (nh > 0) ? 1 : 0);
  } else if (mat == MAT_STONE_TILE && heat > 0) {
    int cool = int(max(1.0, 4.5 * dtScale));
    int nh = max(0, heat - cool);
    cell = packCell(MAT_STONE_TILE, nh, shade, aux6, (nh > 0) ? flags : 0);
  } else if (mat == MAT_RUNE && heat > 64) {
    int cool = int(max(1.0, 3.0 * dtScale));
    int nh = max(64, heat - cool);
    cell = packCell(MAT_RUNE, nh, shade, aux6, (nh > 70) ? flags : 0);
  } else if (mat == MAT_SCORCH && heat > 0) {
    int cool = int(max(1.0, 3.2 * dtScale));
    cell = packCell(MAT_SCORCH, max(0, heat - cool), shade, aux6, 0);
  } else if (mat == MAT_ARMOR_SHARD && heat > 0) {
    int cool = int(max(1.0, 5.2 * dtScale));
    cell = packCell(MAT_ARMOR_SHARD, max(0, heat - cool), shade, aux6, 0);
  }

  // --- 3b. Gentle rolling breeze carries loose post-kill flecks downwind ---
  float gustNoise = valueNoise(arenaPos * 0.008 + vec2(-uTime * 0.16, uTime * 0.07));
  float gustWave  = 0.5 + 0.5 * sin(arenaPos.x * 0.011 + arenaPos.y * 0.0055 - uTime * 1.15 + gustNoise * 4.2);
  float breezeStrength = smoothstep(0.38, 0.90, gustWave);
  vec2 breezeDir = normalize(vec2(0.90, 0.30 + 0.22 * sin(uTime * 0.32 + arenaPos.y * 0.007)));
  {
    vec2 fVel = (texture(uVelTex, vUv).rg - 0.5) * 84.0;
    vec2 effVel = fVel + breezeDir * (1.25 + breezeStrength * 2.65);
    float effSpd = length(effVel);
    if (effSpd > 1.10 && !isAnchored(cellMat(cell))) {
      ivec2 stepDir = ivec2(
        (abs(effVel.x) > abs(effVel.y) * 0.45) ? (effVel.x > 0.0 ? 1 : -1) : 0,
        (abs(effVel.y) > abs(effVel.x) * 0.45) ? (effVel.y > 0.0 ? 1 : -1) : 0
      );
      if (stepDir != ivec2(0)) {
        float advProb = clamp((effSpd - 0.95) * 0.145 * dtScale, 0.0, 0.72);
        vec4 upwind = readCell(coord - stepDir);
        int upMat = cellMat(upwind);
        int curMat = cellMat(cell);
        if (isLoose(upMat) && !isLoose(curMat) && rnd < advProb) {
          cell = upwind;
        } else if (isLoose(curMat) && !isAnchored(cellMat(readCell(coord + stepDir))) && rnd < advProb * 0.80) {
          vec4 baseC = texelFetch(uGroundBaseTex, coord, 0);
          if (cellMat(baseC) != MAT_WATER) cell = baseC;
        }
      }
    }
  }

  // --- 4. Mode A Waterfall Refill / Mode B Puddle Evaporation / Per-Pixel Breeze Cleanup ---
  mat = cellMat(cell);
  heat = cellHeat(cell);
  flags = cellFlags(cell);
  vec4 baseCell = texelFetch(uGroundBaseTex, coord, 0);

  if (uGameMode == 1 && mat == MAT_WATER && flags == 3 && heat == 0) {
    cell = baseCell;
  } else if (uGameMode == 0 && mat != MAT_WATER && mat != MAT_FIRE && cellMat(baseCell) == MAT_WATER) {
    vec2 dFall = arenaPos - vec2(238.0, 74.0);
    bool inFallsPlunge = (dot(dFall, dFall) < 32.0 * 32.0);
    bool hasUpstream = (mW == MAT_WATER || mN == MAT_WATER || mNW == MAT_WATER);
    vec2 dUpper = (arenaPos - vec2(268.0, 96.0)) / vec2(68.0, 36.0);
    vec2 dLower = (arenaPos - vec2(692.0, 404.0)) / vec2(80.0, 42.0);
    bool inPoolBasin = (dot(dUpper, dUpper) < 1.0) || (dot(dLower, dLower) < 1.0);

    if (inFallsPlunge && heat < 165) {
      if (rnd2 < clamp(0.55 * dtScale, 0.12, 0.88)) {
        cell = packCell(MAT_WATER, 138, cellShade(baseCell), cellAux6(baseCell), 1);
      }
    } else if (heat < 110) {
      float refillProb = hasUpstream
        ? clamp(0.62 * dtScale, 0.12, 0.86)
        : ((inPoolBasin && touchesWater) ? clamp(0.28 * dtScale, 0.05, 0.48) : 0.0);
      if (refillProb > 0.0 && rnd2 < refillProb) {
        cell = packCell(MAT_WATER, 128, cellShade(baseCell), cellAux6(baseCell), 1);
      }
    }
  } else if (mat != MAT_WATER && mat != MAT_FIRE && mat != MAT_EMBER && cellMat(baseCell) != MAT_WATER && cellMat(baseCell) != mat) {
    float rate = 0.0;
    if ((mat == MAT_ASH || mat == MAT_ARMOR_SHARD || mat == MAT_AMBER) && heat < 65) {
      rate = 0.45 + 0.85 * breezeStrength;
    } else if (mat == MAT_SCORCH && heat < 35) {
      rate = 0.36 + 0.42 * breezeStrength;
    } else if (mat == MAT_DIRT) {
      rate = 0.28 + 0.24 * breezeStrength;
    }
    if (rate > 0.0 && fract(rnd * 61.7 + rnd2 * 19.3) < uDt * rate) {
      cell = baseCell;
    }
  }

  outSand = cell;
}
`;

// ============================================================================
// 7a. Terrain + Voxel + Smoke + Ground Decals Pass (ZERO nested loops -> instant Windows FXC compile!)
//     Writes gl_FragDepth so hardware DEPTH_TEST occludes entities behind trees/waterfall cleanly!
// ============================================================================
export const TERRAIN_COMPOSITE_FS = `#version 300 es
precision highp float;
precision highp int;
in vec2 vUv;
out vec4 outHdr;

uniform sampler2D uSandTex;
uniform sampler2D uGroundBaseTex;
uniform sampler2D uLightTex;
uniform sampler2D uVelTex;
uniform sampler2D uDyeTex;

uniform ivec2 uSandDim;
uniform float uTime;
uniform float uHdrEncodeScale;
uniform int uGameMode;

uniform vec2 uShakeUv;
uniform vec2 uCursorPos;

uniform vec2 uMoveMarkerPos;
uniform float uMoveMarkerAlpha;

uniform vec2 uFlashGhostPos;
uniform float uFlashGhostAlpha;

uniform vec2 uLolFlashOriginPos;
uniform vec2 uLolFlashDestPos;
uniform float uLolFlashAlpha;

uniform vec2 uChaosRingPos;
uniform float uChaosRingAlpha;
uniform float uChaosBlastRadius;

uniform vec2 uRevivePos;
uniform float uReviveAlpha;

uniform vec2 uHeartGrabPos;
uniform float uHeartGrabAlpha;

uniform int uHasHeart;
uniform vec2 uHeartPos;
uniform float uHeartRadius;

// Boss & Castigo [F] Tactical Telegraphs / Range Circle / Smite Beam
uniform int uBossActive;
uniform vec2 uBossPos;
uniform vec2 uPlayerPos;
uniform float uBossExecuteReady;
uniform float uCastigoRange;
uniform float uCastigoDenyAlpha;
uniform vec2 uCastigoBeamPos;
uniform float uCastigoBeamAlpha;

uniform int uBossHazCount;
uniform vec4 uBossHazPosDir[12]; // xy = pos, zw = dir
uniform vec4 uBossHazMeta[12];   // x = radius, y = prog (<1 tele, >=1 live), z = kind + electro*8, w = length

// CPU-packed dynamic point lights (flat 12-iter branchless loop!)
uniform int uLightCount;
uniform vec4 uLightPosRad[12];
uniform vec4 uLightCol[12];

// Ground contact shadows & wade ripples (capped to 16 active characters)
uniform int uCharCount;
uniform vec4 uCharPos[48];
uniform vec4 uCharMeta[48];

${COMMON_GLSL}

const vec3 kKeyLightCol = vec3(0.95, 0.92, 0.80);
const vec3 kSkyFillCol  = vec3(0.18, 0.28, 0.38);
const vec3 kBrazierCol  = vec3(1.85, 0.64, 0.12);

vec2 decodeVel(vec2 rg) { return (rg - 0.5) * 84.0; }

float evalCaustic(vec2 p, float t) {
  p += 1.05 * vec2(sin(p.y * 0.85 + t), cos(p.x * 0.78 - t * 0.82));
  float a = abs(sin(p.x * 0.88 + 0.65 * sin(p.y * 1.25 - t)));
  float b = abs(sin(p.y * 1.02 + 0.75 * sin(p.x * 1.08 + t * 0.72)));
  return 1.0 - min(a, b);
}

vec3 clampGroundLuminance(vec3 c) {
  float L = dot(c, vec3(0.2126, 0.7152, 0.0722));
  const float L0 = 0.14;
  const float Lm = 0.28;
  if (L > L0) {
    float newL = L0 + (Lm - L0) * (1.0 - exp(-(L - L0) / (Lm - L0)));
    c *= (newL / L);
  }
  return c;
}

float matBevelRank(int m) {
  if (m == MAT_STONE_TILE || m == MAT_RUNE) return 2.0;
  if (m == MAT_MOSS || m == MAT_BUSH || m == MAT_ARMOR_SHARD || m == MAT_AMBER) return 1.5;
  if (m == MAT_GRASS) return 1.0;
  if (m == MAT_DIRT || m == MAT_SHORE) return 0.5;
  if (m == MAT_WATER) return 0.0;
  return 1.0;
}

// Single-target voxel evaluator (ZERO inner loops -> fast flat raymarch!)
float evalVoxelSingle(vec2 p, bool checkFalls, int nearCol, int nearTree, out int vKind, out vec4 vInfo) {
  vKind = 0;
  vInfo = vec4(0.0);
  float bestH = 0.0;

  if (checkFalls) {
    vec2 vpF = floor(p / 2.2) * 2.2 + 1.1;
    if (uGameMode == 1) {
      float partType = 0.0;
      float sh = evalSubstationBankH(vpF, partType);
      if (sh > bestH) {
        bestH = sh;
        vKind = 1;
        vInfo = vec4(partType, (vpF.x - 220.0) / 84.0, (vpF.y - 12.0) / 48.0, 0.0);
      }
    } else {
      float isFalls = 0.0;
      float fh = evalWaterfallOutcropH(vpF, isFalls);
      if (fh > bestH) {
        float streamCX = evalWaterfallStreamX(vpF.y);
        bestH = fh;
        vKind = 1;
        vInfo = vec4(isFalls, (vpF.x - streamCX) / 18.5, (vpF.y - kWaterfallOrigin.y) / 40.0, 0.0);
      }
    }
  }

  if (nearCol >= 0) {
    vec2 vpC = floor(p / 2.0) * 2.0 + 1.0;
    vec2 rel = vpC - kFallenColPos[nearCol];
    if (abs(rel.x) <= 26.0 && abs(rel.y) <= 26.0) {
      vec2 dir = kFallenColDir[nearCol];
      vec2 perp = vec2(-dir.y, dir.x);
      float along = dot(rel, dir);
      float across = dot(rel, perp);
      if (abs(along) < 23.0 && abs(across) < 9.5) {
        float endBreak = 22.0 + 2.5 * sin(across * 0.6 + float(nearCol) * 3.0);
        if (abs(along) < endBreak) {
          float nr = abs(across) / 9.2;
          float cylH = sqrt(max(0.0, 1.0 - nr * nr)) * 12.0;
          float flute = sin(across * 1.45) * 0.65;
          float stepH = max(2.0, floor((cylH + flute) / 2.0) * 2.0);
          if (stepH > bestH) {
            bestH = stepH;
            vKind = 4;
            vInfo = vec4(along / 23.0, across / 9.2, float(nearCol), flute);
          }
        }
      }
    }
  }

  if (nearTree >= 0) {
    vec2 vpT = floor(p / 2.6) * 2.6 + 1.3;
    vec2 dp = vpT - kGladeTreePos[nearTree];
    if (uGameMode == 1) {
      vec2 ad = abs(dp);
      if (ad.x < 24.0 && ad.y < 24.0) {
        float boxR = max(ad.x, ad.y);
        if (boxR < 22.0) {
          float towerH = (boxR < 9.5) ? 44.0 : ((boxR < 15.5) ? 26.0 : 10.0);
          if (ad.y < 3.6 && ad.x < 21.0) towerH = max(towerH, 36.0);
          if (towerH > bestH) {
            bestH = towerH;
            vKind = 2;
            bool isInsTip = (ad.y < 3.2 && ad.x > 16.5 && ad.x < 20.5) || (boxR < 3.2);
            vInfo = vec4(boxR / 22.0, float(nearTree), atan(dp.y, dp.x), isInsTip ? 1.0 : 0.0);
          }
        }
      }
    } else {
      float rSq = dot(dp, dp);
      if (rSq < 42.0 * 42.0) {
        float r = sqrt(rSq);
        float ang = atan(dp.y, dp.x);
        float lobes = 1.0 + 0.14 * sin(ang * 5.0 + float(nearTree) * 1.7) + 0.08 * cos(ang * 8.0 - float(nearTree));
        float tr = r / lobes;
        if (tr < 35.0) {
          float lump = hashFloat(uvec3(uvec2(ivec2(floor(vpT / 7.5)) + 400), uint(nearTree)));
          float dome = sqrt(max(0.0, 1.0 - (tr * tr) / (35.0 * 35.0)));
          float treeH = 14.0 + floor((dome * 30.0 + lump * 6.0) / 2.5) * 2.5;
          if (treeH > bestH) {
            bestH = treeH;
            vKind = 2;
            vInfo = vec4(tr / 35.0, float(nearTree), ang, 0.0);
          }
        }
      }
    }
  }
  return bestH;
}

vec3 shadeTerrainCell(ivec2 sandCoord, vec4 cell, vec2 arenaPos, vec2 fluidUv, out float emissive, out vec3 pureEmissiveCol) {
  int mat   = cellMat(cell);
  float heat = float(cellHeat(cell)) / 255.0;
  float sh   = float(cellShade(cell)) / 255.0;
  int auxRaw = cellAux6(cell);
  float aux  = float(auxRaw) / 63.0;
  int flg    = cellFlags(cell);
  emissive = 0.0;
  pureEmissiveCol = vec3(0.0);

  if (uGameMode == 1) {
    if (mat == MAT_DIRT) {
      return mix(vec3(0.030, 0.036, 0.046), vec3(0.115, 0.128, 0.145), sh * 0.82 + aux * 0.18);
    }
    if (mat == MAT_GRASS) {
      return mix(vec3(0.024, 0.030, 0.040), vec3(0.085, 0.098, 0.114), sh);
    }
    if (mat == MAT_STONE_TILE) {
      if (auxRaw >= 52) return vec3(0.62, 0.44, 0.04) * (0.76 + 0.24 * sh);
      if (auxRaw <= 6)  return vec3(0.022, 0.026, 0.034);
      vec3 col = mix(vec3(0.048, 0.058, 0.072), vec3(0.155, 0.175, 0.200), sh);
      if (heat > 0.05) {
        pureEmissiveCol = vec3(0.18, 0.82, 1.35) * heat * 0.65;
        emissive = heat * 0.50;
      }
      return col;
    }
    if (mat == MAT_RUNE) {
      float pulse = 0.28 + 0.12 * sin(uTime * 4.5 + aux * 12.56);
      float surge = clamp((heat - 0.25) / 0.75, 0.0, 1.0);
      float ev = max(uChaosRingAlpha, max(uReviveAlpha, uHeartGrabAlpha));
      float glow = clamp(pulse + surge * 1.45 + ev * 1.10, 0.22, 2.0);
      vec3 busCol = (flg == 2 || surge > 0.25)
        ? vec3(0.22, 1.15, 2.05)
        : mix(vec3(0.10, 0.68, 0.95), vec3(1.10, 0.76, 0.16), 0.22 + 0.22 * sin(uTime * 3.0 + aux * 6.28));
      pureEmissiveCol = busCol * glow;
      emissive = glow * 0.85;
      return vec3(0.08, 0.16, 0.22);
    }
    if (mat == MAT_SHORE) return mix(vec3(0.018, 0.022, 0.030), vec3(0.14, 0.16, 0.19), sh);
    if (mat == MAT_BUSH)  return (auxRaw >= 52) ? vec3(0.55, 0.38, 0.04) : mix(vec3(0.035, 0.042, 0.055), vec3(0.14, 0.16, 0.19), sh);
    if (mat == MAT_CLIFF) return mix(vec3(0.055, 0.065, 0.080), vec3(0.16, 0.18, 0.21), sh);
    if (mat == MAT_WATER) {
      vec4 baseC = texelFetch(uGroundBaseTex, sandCoord, 0);
      int bMat = cellMat(baseC);
      float bSh = float(cellShade(baseC)) / 255.0;
      int bAuxR = cellAux6(baseC);
      float bAux = float(bAuxR) / 63.0;
      vec3 dryCol = mix(vec3(0.030, 0.036, 0.046), vec3(0.115, 0.128, 0.145), bSh * 0.82 + bAux * 0.18);
      if (bMat == MAT_GRASS) dryCol = mix(vec3(0.024, 0.030, 0.040), vec3(0.085, 0.098, 0.114), bSh);
      else if (bMat == MAT_STONE_TILE) {
        dryCol = (bAuxR >= 52) ? (vec3(0.62, 0.44, 0.04) * (0.76 + 0.24 * bSh))
               : ((bAuxR <= 6) ? vec3(0.022, 0.026, 0.034) : mix(vec3(0.048, 0.058, 0.072), vec3(0.155, 0.175, 0.200), bSh));
      } else if (bMat == MAT_SHORE) {
        dryCol = mix(vec3(0.018, 0.022, 0.030), vec3(0.14, 0.16, 0.19), bSh);
      }

      float wetness = (flg == 2) ? clamp(0.35 + heat * 0.65, 0.0, 1.0) : smoothstep(0.0, 0.58, heat);
      float puddleBlend = clamp(wetness * (0.42 + 0.48 * aux), 0.0, 0.84);
      vec2 fVel = decodeVel(texture(uVelTex, fluidUv).rg);
      vec2 g = clamp(fVel * 0.09, vec2(-2.0), vec2(2.0));
      float ca = smoothstep(0.78, 0.98, evalCaustic(arenaPos * 0.24 + g * 1.4, uTime * 2.2));
      vec3 dampFloor = dryCol * mix(1.0, 0.48, wetness);
      vec3 puddleCol = mix(vec3(0.024, 0.052, 0.082), vec3(0.078, 0.165, 0.235), 0.30 + 0.60 * aux) + vec3(0.14, 0.38, 0.54) * ca * 0.62;
      vec3 col = mix(dampFloor, puddleCol, puddleBlend);

      if (flg == 2 && heat > 0.08) {
        float tick = floor(uTime * 20.0);
        float nArc1 = abs(valueNoise(arenaPos * 0.16 + vec2(tick * 3.7, -tick * 2.3)) - 0.5);
        float nArc2 = abs(valueNoise(arenaPos * 0.34 + vec2(-tick * 5.1, tick * 4.3)) - 0.5);
        float bolt = smoothstep(0.055, 0.006, nArc1) * 0.90 + smoothstep(0.042, 0.004, nArc2) * 0.55;
        vec3 elec = mix(vec3(0.14, 0.95, 1.80), vec3(1.50, 2.40, 3.00), clamp(bolt, 0.0, 1.0));
        pureEmissiveCol = elec * (0.06 + bolt * 1.45) * heat;
        emissive = (0.10 + bolt * 1.10) * heat;
        col = mix(col, vec3(0.06, 0.24, 0.42), heat * 0.35);
      }
      return col;
    }
    if (mat == MAT_SCORCH) {
      vec3 base = mix(vec3(0.008, 0.009, 0.012), vec3(0.028, 0.028, 0.032), sh);
      if (heat > 0.12) {
        pureEmissiveCol = mix(vec3(0.95, 0.38, 0.06), vec3(0.24, 0.95, 1.55), step(0.55, sh)) * heat * 0.45;
        emissive = heat * 0.32;
      }
      return base;
    }
    if (mat == MAT_ASH) return mix(vec3(0.014, 0.016, 0.020), vec3(0.065, 0.068, 0.074), sh);
    if (mat == MAT_ARMOR_SHARD) {
      return (auxRaw > 32) ? vec3(0.75, 0.52, 0.06) * (0.65 + 0.35 * sh) : vec3(0.45, 0.52, 0.62) * (0.65 + 0.35 * sh);
    }
  }

  if (mat == MAT_GRASS) {
    if (auxRaw >= 62) return vec3(0.46, 0.44, 0.34);
    if (auxRaw >= 60) return vec3(0.48, 0.30, 0.06);
    float gust = 0.5 + 0.5 * sin(arenaPos.x * 0.022 + arenaPos.y * 0.032 - uTime * 1.35);
    vec3 deep = vec3(0.016, 0.068, 0.046);
    vec3 mid  = vec3(0.046, 0.145, 0.072);
    vec3 tip  = vec3(0.095, 0.210, 0.092);
    vec3 col  = mix(deep, mid, smoothstep(0.10, 0.85, sh));
    col = mix(col, tip, smoothstep(0.62, 0.90, aux) * 0.45);
    return col * (0.90 + 0.18 * gust * sh);
  }
  if (mat == MAT_MOSS)  return mix(vec3(0.014, 0.056, 0.032), vec3(0.058, 0.155, 0.062), sh);
  if (mat == MAT_DIRT)  return mix(vec3(0.052, 0.042, 0.034), vec3(0.165, 0.122, 0.082), sh * 0.84 + aux * 0.16);
  if (mat == MAT_SHORE) {
    vec3 col = mix(vec3(0.135, 0.128, 0.102), vec3(0.036, 0.038, 0.035), aux * 0.65) * (0.72 + 0.36 * sh);
    if (flg == 1 && heat > 0.03) {
      float wisp = valueNoise(arenaPos * 0.14 - vec2(0.0, uTime * 4.5));
      col = mix(col, vec3(0.28, 0.32, 0.34), heat * (0.35 + 0.45 * wisp));
      pureEmissiveCol = mix(vec3(0.32, 0.38, 0.42), vec3(0.85, 0.38, 0.12), smoothstep(0.60, 0.95, heat)) * heat * (0.35 + 0.45 * wisp);
      emissive = heat * 0.25;
    }
    return col;
  }
  if (mat == MAT_STONE_TILE) {
    vec3 col = mix(vec3(0.048, 0.062, 0.082), vec3(0.145, 0.162, 0.178), sh);
    if (auxRaw >= 50) col = mix(col, vec3(0.32, 0.20, 0.055), 0.80);
    if (heat > 0.05) {
      if (flg == 2) {
        pureEmissiveCol = vec3(0.15, 0.75, 1.15) * heat * 0.65;
        emissive = heat * 0.55;
      } else {
        pureEmissiveCol = fireColour(heat * 0.55) * heat * 0.70;
        emissive = heat * 0.50;
      }
    }
    return col;
  }
  if (mat == MAT_RUNE) {
    float ambientPulse = 0.24 + 0.08 * sin(uTime * 2.2 + aux * 6.28);
    float surge = clamp((heat - 0.25) / 0.75, 0.0, 1.0);
    float globalEvent = max(uChaosRingAlpha, max(uReviveAlpha, uHeartGrabAlpha));
    float glow = clamp(ambientPulse + surge * 1.15 + globalEvent * 0.95, 0.18, 1.65);
    vec3 rCol = (flg == 2 || uReviveAlpha > 0.05)
      ? vec3(0.18, 0.92, 1.45)
      : mix(vec3(0.04, 0.58, 0.68), vec3(0.95, 0.72, 0.18), uHeartGrabAlpha * 0.8 + uChaosRingAlpha * 0.6);
    pureEmissiveCol = rCol * glow;
    emissive = glow * 0.85;
    return vec3(0.06, 0.14, 0.18);
  }
  if (mat == MAT_BUSH)  return mix(vec3(0.008, 0.036, 0.022), vec3(0.038, 0.118, 0.044), sh);
  if (mat == MAT_CLIFF) return mix(vec3(0.065, 0.075, 0.088), vec3(0.155, 0.168, 0.175), sh);
  if (mat == MAT_WATER) {
    vec2 fVel = decodeVel(texture(uVelTex, fluidUv).rg);
    vec2 g = clamp(fVel * 0.09, vec2(-2.0), vec2(2.0));
    vec2 flowPos = arenaPos + vec2(-uTime * 9.0, -uTime * 6.0);
    vec2 q = floor(arenaPos / 1.6) * 1.6 + g * 3.0;
    float ca = smoothstep(0.78, 0.98, evalCaustic(flowPos * 0.21 + g * 1.4, uTime * 1.15));

    vec2 pebCell = fract(q / 8.5) - 0.5;
    float peb = smoothstep(0.46, 0.24, length(pebCell + (valueNoise(floor(q / 8.5) * 3.7) - 0.5) * 0.25));
    vec3 bedCol = mix(vec3(0.04, 0.09, 0.11), vec3(0.15, 0.22, 0.20), peb * sh);
    vec3 deepWater = vec3(0.014, 0.088, 0.135);
    vec3 col = mix(bedCol * vec3(0.62, 1.05, 1.08), deepWater, smoothstep(0.05, 0.78, aux));
    col += vec3(0.10, 0.34, 0.38) * ca * (1.0 - 0.35 * aux);

    float rimFoam = smoothstep(0.16, 0.02, aux + 0.03 * sin(uTime * 2.2 + arenaPos.x * 0.14 + arenaPos.y * 0.10));
    vec2 plungeRel = (arenaPos - vec2(246.0, 71.0)) / vec2(23.0, 10.5);
    float plungeR = length(plungeRel);
    if (plungeR < 1.35) {
      float churn = valueNoise(arenaPos * 0.24 - vec2(0.0, uTime * 7.5)) * 0.65
                  + valueNoise(arenaPos * 0.45 + vec2(uTime * 3.0, -uTime * 9.0)) * 0.35;
      float ringWave = 0.5 + 0.5 * sin(plungeR * 12.0 - uTime * 8.5);
      float plungeApron = smoothstep(1.30, 0.20, plungeR) * (0.45 + 0.55 * churn)
                        + smoothstep(1.25, 0.55, plungeR) * smoothstep(0.55, 0.95, ringWave) * 0.32;
      rimFoam = max(rimFoam, clamp(plungeApron, 0.0, 1.0));
    }
    col = mix(col, vec3(0.52, 0.76, 0.80), rimFoam * 0.62);

    float glint = smoothstep(0.42, 1.35, dot(g, kToKeyLight) + ca * 0.55);
    col += vec3(0.48, 0.64, 0.72) * glint * 0.45;

    if (flg == 2 && heat > 0.08) {
      float tick = floor(uTime * 16.0);
      float nArc1 = abs(valueNoise(arenaPos * 0.13 + vec2(tick * 3.7, -tick * 2.3)) - 0.5);
      float nArc2 = abs(valueNoise(arenaPos * 0.28 + vec2(-tick * 5.1, tick * 4.3)) - 0.5);
      float bolt = smoothstep(0.075, 0.008, nArc1) * 0.85 + smoothstep(0.055, 0.005, nArc2) * 0.55;
      vec3 elec = mix(vec3(0.16, 0.95, 1.65), vec3(1.25, 2.25, 2.85), clamp(bolt, 0.0, 1.0));
      pureEmissiveCol = elec * (0.28 + bolt * 1.45) * heat;
      emissive = (0.35 + bolt * 1.25) * heat;
      col = mix(col, vec3(0.14, 0.52, 0.78), heat * 0.45);
    } else if (heat > 0.04) {
      col = mix(col, vec3(0.68, 0.86, 0.92), clamp(heat * 0.95, 0.0, 0.85));
      pureEmissiveCol = vec3(0.18, 0.34, 0.40) * heat * 0.35;
      emissive = heat * 0.18;
    }
    return col;
  }
  if (mat == MAT_FIRE) {
    float core = 0.0;
    int mR = cellMat(texelFetch(uSandTex, clamp(sandCoord + ivec2( 1,  0), ivec2(0), uSandDim - 1), 0));
    int mL = cellMat(texelFetch(uSandTex, clamp(sandCoord + ivec2(-1,  0), ivec2(0), uSandDim - 1), 0));
    int mU = cellMat(texelFetch(uSandTex, clamp(sandCoord + ivec2( 0,  1), ivec2(0), uSandDim - 1), 0));
    int mD = cellMat(texelFetch(uSandTex, clamp(sandCoord + ivec2( 0, -1), ivec2(0), uSandDim - 1), 0));
    if (mR == MAT_FIRE || mR == MAT_EMBER) core += 0.25;
    if (mL == MAT_FIRE || mL == MAT_EMBER) core += 0.25;
    if (mU == MAT_FIRE || mU == MAT_EMBER) core += 0.25;
    if (mD == MAT_FIRE || mD == MAT_EMBER) core += 0.25;
    float tongue = valueNoise(arenaPos * 0.30 + vec2(sin(uTime * 2.5) * 0.6, uTime * 7.5));
    float flick = 0.86 + 0.22 * sin(uTime * 22.0 + sh * 31.0);
    float temp = clamp(0.12 + 0.30 * core + 0.28 * heat + 0.26 * tongue, 0.0, 0.94);
    pureEmissiveCol = fireColour(temp) * (0.95 + 0.48 * temp) * flick;
    emissive = 0.55 + temp * 0.85;
    return vec3(0.08, 0.03, 0.01);
  }
  if (mat == MAT_EMBER) {
    vec3 eCol;
    if (auxRaw == 63) {
      eCol = mix(vec3(0.32, 0.24, 0.05), vec3(1.45, 1.25, 0.28), heat);
    } else if (auxRaw == 62) {
      float spark = 0.72 + 0.40 * sin(uTime * 38.0 + arenaPos.x * 0.8 + arenaPos.y * 0.6);
      eCol = mix(vec3(0.08, 0.24, 0.48), vec3(0.38, 1.48, 2.20) * spark, heat);
    } else {
      eCol = fireColour(heat * 0.68) * (0.65 + 0.85 * heat);
    }
    pureEmissiveCol = eCol * heat;
    emissive = heat * 1.25;
    return vec3(0.06, 0.03, 0.02);
  }
  if (mat == MAT_ASH) return mix(vec3(0.042, 0.045, 0.052), vec3(0.135, 0.138, 0.145), sh);
  if (mat == MAT_SCORCH) {
    vec3 base = mix(vec3(0.022, 0.020, 0.024), vec3(0.058, 0.046, 0.042), sh);
    if (heat > 0.08) {
      pureEmissiveCol = fireColour(heat * 0.35) * heat * 0.65;
      emissive = heat * 0.45;
    }
    return base;
  }
  if (mat == MAT_ARMOR_SHARD) {
    return (auxRaw > 32)
      ? vec3(0.58, 0.04, 0.06) * (0.65 + 0.35 * sh)
      : vec3(0.42, 0.32, 0.20) * (0.65 + 0.35 * sh);
  }
  if (mat == MAT_SKULL) {
    return (auxRaw < 12) ? vec3(0.02, 0.02, 0.025) : mix(vec3(0.32, 0.30, 0.24), vec3(0.56, 0.52, 0.42), sh);
  }
  return vec3(0.04, 0.11, 0.06);
}

vec3 evalDynamicLightsFast(vec2 arenaPos) {
  vec3 light = vec3(0.0);
  for (int i = 0; i < 12; ++i) {
    if (i >= uLightCount) break;
    vec4 pr = uLightPosRad[i];
    vec2 dV = arenaPos - pr.xy;
    float dSq = dot(dV, dV);
    float maxR = pr.z;
    if (dSq < maxR * maxR) {
      float fade = smoothstep(maxR, maxR * 0.26, sqrt(dSq));
      float att = (1.0 / (1.0 + dSq / max(pr.w * pr.w, 1.0))) * fade;
      light += uLightCol[i].rgb * att;
    }
  }
  if (uHeartGrabAlpha > 0.01) {
    float progress = 1.0 - uHeartGrabAlpha;
    float waveR = mix(20.0, 840.0, progress);
    float dg = length(arenaPos - uHeartGrabPos);
    float waveBand = exp(-pow((dg - waveR) / 92.0, 2.0));
    float globalBloom = smoothstep(0.0, 0.85, uHeartGrabAlpha) * 0.45;
    vec3 gloryCol = mix(vec3(1.45, 1.02, 0.28), vec3(1.65, 0.35, 0.62), 0.35 + 0.35 * sin(dg * 0.02 - uTime * 8.0));
    light += gloryCol * (globalBloom + waveBand * 1.25 * uHeartGrabAlpha);
  }
  return light;
}

void main() {
  vec2 suv = vec2(vUv.x, 1.0 - vUv.y) + uShakeUv;
  float baseInvD;
  vec2 groundArena = unprojectScreenToArena(suv, baseInvD);

  float flickA = 0.90 + 0.14 * sin(uTime * 11.5) + 0.06 * sin(uTime * 23.0);
  float flickB = 0.90 + 0.14 * sin(uTime * 10.2 + 2.1) + 0.06 * cos(uTime * 21.5);

  bool checkFalls = (groundArena.x >= 92.0 && groundArena.x <= 332.0 && groundArena.y >= -188.0 && groundArena.y <= 98.0);
  bool checkCols  = (groundArena.x >= 862.0 && groundArena.y >= 245.0 && groundArena.y <= 345.0) ||
                    (groundArena.x >= 225.0 && groundArena.x <= 315.0 && groundArena.y >= 460.0);
  bool checkTrees = (groundArena.y <= 115.0 && (groundArena.x <= 155.0 || groundArena.x >= 805.0)) ||
                    (groundArena.y >= 445.0 && (groundArena.x <= 255.0 || groundArena.x >= 705.0));

  int nearCol = -1;
  if (checkCols) {
    nearCol = (groundArena.x > 550.0) ? 0 : 1;
  }
  int nearTree = -1;
  if (checkTrees) {
    vec2 treeQuery = groundArena + vec2(0.0, 20.0);
    float bestTSq = 66.0 * 66.0;
    for (int t = 0; t < 10; ++t) {
      vec2 dt = treeQuery - kGladeTreePos[t];
      float dSq = dot(dt, dt);
      if (dSq < bestTSq) {
        bestTSq = dSq;
        nearTree = t;
      }
    }
  }

  bool hitVoxel = false;
  int hitKind = 0;
  vec4 hitInfo = vec4(0.0);
  vec2 hitArena = groundArena;
  float hitZ = 0.0;
  bool hitTopFace = true;

  if (checkFalls || nearCol >= 0 || nearTree >= 0) {
    float kMaxZ = (nearTree >= 0) ? 48.0 : (checkFalls ? 40.0 : 14.0);
    int kSteps  = (nearTree >= 0) ? 16   : (checkFalls ? 16   : 7);
    float kStepZ = kMaxZ / float(kSteps);
    float prevZ = kMaxZ;
    for (int s = 0; s <= 16; ++s) {
      if (s > kSteps) break;
      float z = kMaxZ - float(s) * kStepZ;
      vec2 raySuv = vec2(suv.x, suv.y + (z / kArenaH) * (kCamLiftZ * baseInvD));
      float tmpInvD;
      vec2 sampleArena = unprojectScreenToArena(raySuv, tmpInvD);
      int vk;
      vec4 vi;
      float h = evalVoxelSingle(sampleArena, checkFalls, nearCol, nearTree, vk, vi);
      if (h > 0.0 && z <= h) {
        hitVoxel = true;
        hitKind = vk;
        hitInfo = vi;
        hitArena = sampleArena;
        hitZ = z;
        hitTopFace = (prevZ > h - 0.5) && (z >= h - kStepZ * 1.15);
        break;
      }
      prevZ = z;
    }
  }

  vec3 hdr = vec3(0.0);
  float bloomMask = 0.0;
  bool inGround = (groundArena.x >= 0.0 && groundArena.x <= kArenaW &&
                   groundArena.y >= 0.0 && groundArena.y <= kArenaH);
  vec2 fluidUv = clamp(groundArena / vec2(kArenaW, kArenaH), vec2(0.002), vec2(0.998));
  vec4 fluidDyeGround = texture(uDyeTex, fluidUv) * 4.0;
  vec3 dynL = (hitVoxel || inGround) ? evalDynamicLightsFast(hitVoxel ? hitArena : groundArena) : vec3(0.0);

  if (hitVoxel) {
    vec2 qHit = floor(hitArena / 2.2) * 2.2;
    float grain = hashFloat(uvec3(uvec2(ivec2(qHit + 600.0)), uint(max(hitZ, 0.0) * 3.0) + 19u));
    vec3 vAlbedo = vec3(0.16);
    vec3 vEmissiveCol = vec3(0.0);
    float vEmMask = 0.0;

    if (hitKind == 1) {
      if (uGameMode == 1) {
        if (hitInfo.x > 1.5) {
          float rib = 0.68 + 0.32 * sin(hitZ * 1.8);
          float pulse = 0.72 + 0.28 * sin(uTime * 11.0 + hitArena.x * 0.15);
          vAlbedo = mix(vec3(0.09, 0.22, 0.30), vec3(0.22, 0.52, 0.66), rib);
          if (hitZ > 31.0) {
            vEmissiveCol = vec3(0.28, 1.25, 2.20) * pulse * 0.75;
            vEmMask = 0.68;
          }
        } else if (hitInfo.x > 0.5) {
          vAlbedo = mix(vec3(0.04, 0.055, 0.075), vec3(0.14, 0.165, 0.20), grain);
        } else {
          vAlbedo = hitTopFace
            ? mix(vec3(0.10, 0.12, 0.145), vec3(0.22, 0.25, 0.29), grain)
            : mix(vec3(0.06, 0.075, 0.095), vec3(0.16, 0.185, 0.22), clamp(hitZ / 26.0, 0.0, 1.0));
        }
      } else if (hitInfo.x > 1.5) {
        float uFall = hitInfo.y;
        vec2 flowP = hitArena + vec2(0.0, -uTime * 28.0);
        float ca = smoothstep(0.70, 0.96, evalCaustic(flowP * 0.22, uTime * 1.4));
        float accel = smoothstep(4.0, 38.0, hitArena.y);
        float riffle = smoothstep(0.58, 0.90, valueNoise(vec2(uFall * 7.5, flowP.y * 0.22))) * accel;
        float edgeFoam = smoothstep(0.68, 0.98, abs(uFall)) * 0.44;
        vAlbedo = mix(vec3(0.022, 0.13, 0.19), vec3(0.09, 0.34, 0.42), 0.35 + 0.65 * ca);
        float foam = clamp(riffle * 0.78 + edgeFoam, 0.0, 1.0);
        vAlbedo = mix(vAlbedo, vec3(0.58, 0.82, 0.88), foam);
        vEmissiveCol = vec3(0.08, 0.20, 0.25) * foam * 0.30;
        vEmMask = foam * 0.12;
      } else if (hitInfo.x > 0.5) {
        float uFall = hitInfo.y;
        float flow = hitZ * 0.34 + uTime * 16.0;
        float streak = valueNoise(vec2(uFall * 9.5, flow)) * 0.62 + valueNoise(vec2(uFall * 19.0 + 3.1, flow * 1.7)) * 0.38;
        float crestFoam = smoothstep(20.5, 26.5, hitZ) * 0.58;
        float edgeFoam = smoothstep(0.66, 0.98, abs(uFall)) * 0.42;
        float plungeFoam = smoothstep(9.5, 2.0, hitZ) * 0.88;
        float foam = clamp(smoothstep(0.52, 0.86, streak) + crestFoam + edgeFoam + plungeFoam, 0.0, 1.0);
        vAlbedo = mix(mix(vec3(0.03, 0.19, 0.27), vec3(0.14, 0.45, 0.54), streak), vec3(0.68, 0.88, 0.94), foam);
        vEmissiveCol = vec3(0.12, 0.28, 0.34) * foam * 0.40;
        vEmMask = foam * 0.18;
      } else if (hitTopFace) {
        vAlbedo = mix(vec3(0.018, 0.068, 0.036), vec3(0.072, 0.175, 0.064), grain);
      } else {
        float strata = 0.72 + 0.28 * sin(hitZ * 0.85 + grain * 2.5);
        vec3 rockCol = mix(vec3(0.095, 0.105, 0.118), vec3(0.215, 0.220, 0.225), grain) * strata;
        float rootMask = smoothstep(0.76, 0.88, valueNoise(vec2(hitArena.x * 0.18, hitZ * 0.06)));
        float ivyMask  = smoothstep(0.60, 0.76, valueNoise(hitArena * 0.08 + vec2(0.0, hitZ * 0.05))) * smoothstep(6.0, 24.0, hitZ);
        vAlbedo = mix(rockCol, vec3(0.115, 0.075, 0.045), rootMask * 0.85);
        vAlbedo = mix(vAlbedo, vec3(0.038, 0.130, 0.048), ivyMask * 0.75);
      }
    } else if (hitKind == 2) {
      if (uGameMode == 1) {
        float lattice = step(0.38, abs(sin((hitArena.x - hitArena.y) * 0.52))) *
                        step(0.38, abs(sin((hitArena.x + hitArena.y) * 0.52)));
        if (hitZ < 10.5) {
          bool haz = (hitZ > 7.0 && !hitTopFace);
          float st = step(0.5, fract((hitArena.x + hitArena.y) * 0.14));
          vAlbedo = haz ? ((st > 0.5) ? vec3(0.60, 0.44, 0.05) : vec3(0.03, 0.035, 0.045))
                        : mix(vec3(0.06, 0.07, 0.085), vec3(0.14, 0.16, 0.18), grain);
        } else {
          vAlbedo = mix(vec3(0.042, 0.055, 0.075), vec3(0.18, 0.22, 0.28), lattice * 0.72 + (hitTopFace ? 0.24 : 0.0));
        }
        if (hitInfo.w > 0.5 && hitZ > 32.0) {
          float blink = 0.75 + 0.25 * sin(uTime * 12.0 + hitInfo.y * 1.7);
          vec3 beacon = (mod(hitInfo.y, 2.0) < 0.5) ? vec3(0.24, 1.15, 2.05) : vec3(1.85, 0.72, 0.12);
          vEmissiveCol = beacon * blink;
          vEmMask = 0.72;
        }
      } else {
        float radial = hitInfo.x;
        float ang = hitInfo.z;
        if (hitZ < 16.0 && radial < 0.38) {
          vAlbedo = mix(vec3(0.085, 0.056, 0.034), vec3(0.155, 0.102, 0.062), grain);
        } else {
          float keySide = clamp(0.55 - 0.50 * (radial * dot(vec2(cos(ang), sin(ang)), -kToKeyLight)), 0.0, 1.0);
          float crownH = smoothstep(12.0, 44.0, hitZ);
          vAlbedo = mix(vec3(0.012, 0.048, 0.036), mix(vec3(0.038, 0.128, 0.064), vec3(0.108, 0.225, 0.078), keySide * crownH),
                        (hitTopFace ? 0.92 : 0.38) * (0.65 + 0.35 * grain));
        }
      }
    } else if (hitKind == 4) {
      float flute = hitInfo.w;
      vec3 colStone = mix(vec3(0.095, 0.110, 0.128), vec3(0.220, 0.232, 0.235), (hitTopFace ? 0.85 : 0.35) * (0.78 + 0.22 * grain) + flute * 0.12);
      float mossM = step(0.54, valueNoise(hitArena * 0.11 + vec2(3.1, 7.2))) * (hitTopFace ? 0.85 : 0.30);
      vAlbedo = mix(colStone, vec3(0.042, 0.135, 0.048), mossM);
    }

    vec2 hitUv = clamp(hitArena / vec2(kArenaW, kArenaH), vec2(0.002), vec2(0.998));
    vec4 sL = texture(uLightTex, hitUv);
    float hitOut = max(max(-hitArena.x, hitArena.x - kArenaW),
                       max(-hitArena.y, hitArena.y - kArenaH));
    if (hitOut > 0.0) {
      float tOut = smoothstep(0.0, 30.0, hitOut);
      sL.r = mix(sL.r, 0.86, tOut);
      sL.a = mix(sL.a, 0.92, tOut);
    }
    vec3 brazierL = kBrazierCol * (sL.g * flickA + sL.b * flickB) * 0.75;
    vec3 amb = kSkyFillCol * (hitTopFace ? 1.45 : 1.05) + kKeyLightCol * (hitTopFace ? 0.88 : 0.28) * sL.r + brazierL;
    vec4 hitDye = texture(uDyeTex, hitUv) * 4.0;
    hdr = vAlbedo * (amb + dynL * 0.85 + flameTone(hitDye.rgb) * 0.55) + vEmissiveCol;
    bloomMask = vEmMask;
  } else if (inGround) {
    ivec2 rawCoord = clamp(ivec2(fluidUv * vec2(uSandDim)), ivec2(0), uSandDim - ivec2(1));
    vec4 rawCell = texelFetch(uSandTex, rawCoord, 0);
    int rawMat = cellMat(rawCell);

    ivec2 sandCoord = rawCoord;
    vec4 cell = rawCell;
    float grassBendMag = 0.0;
    if (uGameMode == 0 && (rawMat == MAT_GRASS || rawMat == MAT_BUSH || rawMat == MAT_MOSS)) {
      vec2 bend = clamp(decodeVel(texture(uVelTex, fluidUv).rg) * 0.24, vec2(-4.2), vec2(4.2));
      grassBendMag = length(bend);
      ivec2 bCoord = clamp(ivec2((groundArena - bend) / vec2(kArenaW, kArenaH) * vec2(uSandDim)), ivec2(0), uSandDim - ivec2(1));
      vec4 bCell = texelFetch(uSandTex, bCoord, 0);
      int bm = cellMat(bCell);
      if (bm == MAT_GRASS || bm == MAT_BUSH || bm == MAT_MOSS) {
        sandCoord = bCoord;
        cell = bCell;
      }
    }

    float matEmissive = 0.0;
    vec3 pureEmCol = vec3(0.0);
    vec3 albedo = shadeTerrainCell(sandCoord, cell, groundArena, fluidUv, matEmissive, pureEmCol);
    if (grassBendMag > 0.35) {
      albedo *= 1.0 + clamp((grassBendMag - 0.35) * 0.055, 0.0, 0.20);
    }

    float curRank = matBevelRank(cellMat(cell));
    float upRank = matBevelRank(cellMat(texelFetch(uSandTex, clamp(sandCoord + ivec2(0, -1), ivec2(0), uSandDim - ivec2(1)), 0)));
    float dnRank = matBevelRank(cellMat(texelFetch(uSandTex, clamp(sandCoord + ivec2(0,  1), ivec2(0), uSandDim - ivec2(1)), 0)));
    if (curRank > upRank + 0.3) albedo *= 1.18;
    if (curRank < upRank - 0.3) albedo *= 0.78;
    if (curRank > dnRank + 0.3) albedo *= 0.88;

    vec2 sway = vec2(sin(uTime * 0.65 + groundArena.y * 0.02), cos(uTime * 0.52 + groundArena.x * 0.02)) * 0.0020;
    vec4 sL = texture(uLightTex, fluidUv);
    float sunVis = texture(uLightTex, clamp(fluidUv + sway, vec2(0.002), vec2(0.998))).r;

    float entShadow = 1.0;
    float wadeRipple = 0.0;
    for (int i = 0; i < 48; ++i) {
      if (i >= uCharCount) break;
      vec2 ep = uCharPos[i].xy;
      int cKind = int(uCharMeta[i].z + 0.5);
      int cFlags = int(uCharMeta[i].w + 0.5);
      bool isTankSh = (cKind == 1 && (cFlags & 524288) != 0);
      float shScale = (cKind == 10) ? 2.25 : ((cKind == 8) ? clamp(uCharMeta[i].x / 13.5, 0.50, 1.05) : (isTankSh ? 1.42 : 1.0));
      vec2 dd = groundArena - (ep + vec2(6.0, 5.0) * shScale);
      if (abs(dd.x) < 28.0 * shScale && abs(dd.y) < 24.0 * shScale) {
        vec2 shD = vec2(dot(dd, vec2(0.78, 0.62)) / (15.5 * shScale), dot(dd, vec2(-0.62, 0.78)) / (8.5 * shScale));
        float sh = smoothstep(1.12, 0.32, length(shD));
        entShadow = min(entShadow, 1.0 - sh * ((cKind == 8) ? 0.52 : ((cKind == 10) ? 0.72 : 0.62)));
      }
      if (cKind == 1 && (cFlags & 256) != 0) {
        float dw = length(groundArena - ep);
        if (dw < 24.0) {
          float cyc = fract(uTime * 1.85 + uCharMeta[i].y * 0.15);
          float r1 = smoothstep(2.2, 0.0, abs(dw - (7.0 + cyc * 14.0))) * (1.0 - cyc);
          float r2 = smoothstep(2.0, 0.0, abs(dw - (7.0 + fract(cyc + 0.5) * 14.0))) * (1.0 - fract(cyc + 0.5));
          wadeRipple = max(wadeRipple, (r1 + r2) * 0.75);
        }
      }
    }

    float gladePool = exp(-dot((fluidUv - vec2(0.5)) * vec2(1.15, 1.10), (fluidUv - vec2(0.5)) * vec2(1.15, 1.10)));
    vec3 brazierL = (uGameMode == 1)
      ? (vec3(0.32, 1.05, 2.05) * sL.g * flickA + vec3(1.80, 0.92, 0.18) * sL.b * flickB) * 0.85
      : (kBrazierCol * (sL.g * flickA + sL.b * flickB) * 0.92);
    vec3 keyCol = (uGameMode == 1) ? vec3(0.72, 0.84, 0.98) : kKeyLightCol;
    vec3 baseLight = (kSkyFillCol * (0.95 + 0.35 * gladePool) * sL.a + keyCol * sunVis * (0.65 + 0.35 * gladePool) + brazierL) * entShadow;

    float fluidEdge = smoothstep(0.0, 22.0, min(min(groundArena.x, kArenaW - groundArena.x),
                                                min(groundArena.y, kArenaH - groundArena.y)));
    vec3 litGround = clampGroundLuminance(albedo * (baseLight + dynL + flameTone(fluidDyeGround.rgb) * 0.48 * fluidEdge));

    hdr = litGround + pureEmCol;
    bloomMask = clamp(matEmissive, 0.0, 1.0);
    if (wadeRipple > 0.01) {
      hdr += vec3(0.45, 0.92, 1.05) * wadeRipple * 0.75;
      bloomMask = max(bloomMask, wadeRipple * 0.28);
    }

    // --- Boss Tactical Telegraphs & Danger Zones (Nidalee-Q AimSight, Circles, Thin Lines/Rails) ---
    for (int hi = 0; hi < 12; ++hi) {
      if (hi >= uBossHazCount) break;
      vec2 hzPos = uBossHazPosDir[hi].xy;
      vec2 hzDir = uBossHazPosDir[hi].zw;
      float hzRad = uBossHazMeta[hi].x;
      float prog  = uBossHazMeta[hi].y;
      int hzFlags = int(uBossHazMeta[hi].z + 0.5);
      int hzKind  = hzFlags & 7;
      bool isElec = (hzFlags & 8) != 0;
      float hzLen = uBossHazMeta[hi].w;
      bool isLive = (prog >= 1.0);
      float liveT = clamp(prog - 1.0, 0.0, 1.0);

      if (hzKind == 0) {
        float d = length(groundArena - hzPos);
        if (d < hzRad + 6.0) {
          vec3 warnCol = isElec ? vec3(0.22, 1.45, 2.55) : vec3(2.20, 0.36, 0.14);
          vec3 hotCol  = isElec ? vec3(1.85, 2.65, 3.20) : vec3(2.95, 1.85, 0.42);
          if (!isLive) {
            float outerRing = smoothstep(3.0, 0.0, abs(d - hzRad));
            float fillR = hzRad * clamp(prog, 0.0, 1.0);
            float innerEdge = smoothstep(3.2, 0.0, abs(d - fillR));
            float tint = smoothstep(hzRad, 0.0, d) * (0.14 + 0.24 * prog);
            float innerFill = smoothstep(fillR + 2.0, fillR - 3.0, d) * 0.22 * prog;
            float urgent = (prog > 0.78) ? (0.75 + 0.25 * sin(uTime * 48.0)) : 1.0;
            hdr = mix(hdr, vec3(0.02, 0.01, 0.02), tint * 0.55);
            hdr += mix(warnCol, hotCol, innerEdge * 0.65) * (outerRing * 1.15 + innerEdge * 1.10 + innerFill) * urgent;
            bloomMask = max(bloomMask, clamp((outerRing + innerEdge) * 0.75, 0.0, 1.0));
          } else {
            float fade = 1.0 - liveT;
            float blast = smoothstep(hzRad * 1.08, 0.0, d) * fade;
            float ring  = smoothstep(6.0, 0.0, abs(d - hzRad * (0.65 + 0.45 * liveT))) * fade;
            hdr += mix(warnCol, hotCol, blast) * (blast * 1.65 + ring * 1.45);
            bloomMask = max(bloomMask, clamp((blast + ring) * 0.92, 0.0, 1.0));
          }
        }
      } else if (hzKind == 1) {
        vec2 rel = groundArena - hzPos;
        float along  = dot(rel, hzDir);
        float across = abs(dot(rel, vec2(-hzDir.y, hzDir.x)));
        if (along >= -6.0 && along <= hzLen + 8.0 && across <= hzRad + 5.0) {
          float inBox = smoothstep(hzRad + 2.0, hzRad - 2.0, across)
                      * smoothstep(-4.0, 4.0, along) * smoothstep(hzLen + 4.0, hzLen - 4.0, along);
          float border = smoothstep(3.0, 0.0, abs(across - hzRad)) * step(0.0, along) * step(along, hzLen);
          float chev = smoothstep(0.65, 0.95, sin((along - across * 0.85) * 0.22 - uTime * 16.0));
          if (!isLive) {
            float pFill = smoothstep(hzLen * prog + 12.0, hzLen * prog - 12.0, along);
            hdr = mix(hdr, vec3(0.05, 0.01, 0.01), inBox * 0.35);
            hdr += vec3(2.35, 0.28, 0.12) * (border * 1.35 + inBox * (0.16 + 0.22 * pFill + 0.32 * chev));
            bloomMask = max(bloomMask, clamp(border * 0.80 + chev * inBox * 0.35, 0.0, 1.0));
          } else {
            float fade = 1.0 - liveT;
            hdr += vec3(2.75, 0.85, 0.18) * (inBox * 0.95 + border * 1.20) * fade;
            bloomMask = max(bloomMask, clamp(inBox * fade * 0.85, 0.0, 1.0));
          }
        }
      } else if (hzKind == 2) {
        vec2 rel = groundArena - hzPos;
        float along  = dot(rel, hzDir);
        float across = abs(dot(rel, vec2(-hzDir.y, hzDir.x)));
        if (along >= 12.0 && along <= hzLen && across <= hzRad * 2.6) {
          if (!isLive) {
            float wWarn = mix(hzRad * 1.35, hzRad * 0.72, clamp(prog, 0.0, 1.0));
            float rail  = smoothstep(2.6, 0.0, abs(across - wWarn));
            float mid   = smoothstep(wWarn, 0.0, across) * (0.14 + 0.24 * prog);
            float pulse = 0.70 + 0.30 * sin(uTime * 36.0);
            vec3 cW = mix(vec3(0.20, 1.45, 2.55), vec3(2.65, 2.10, 0.35), smoothstep(0.65, 1.0, prog));
            hdr += cW * (rail * 1.15 + mid) * pulse;
            bloomMask = max(bloomMask, clamp(rail * 0.72, 0.0, 1.0));
          } else {
            float tick = floor(uTime * 38.0);
            float zig  = (valueNoise(vec2(along * 0.12 + tick * 2.3, float(hi) * 1.7)) - 0.5) * 4.5;
            float dBeam = abs(dot(rel, vec2(-hzDir.y, hzDir.x)) - zig);
            float core  = smoothstep(hzRad * 0.58, 0.0, dBeam);
            float body  = smoothstep(hzRad * 1.25, hzRad * 0.25, dBeam);
            float halo  = exp(-(across * across) / (hzRad * hzRad * 2.1));
            float strobe = 0.82 + 0.18 * sin(uTime * 95.0);
            vec3 beamC = mix(vec3(0.18, 1.55, 3.10), vec3(2.95, 3.35, 3.70), core);
            hdr += beamC * (core * 2.25 + body * 1.10 + halo * 0.45) * strobe;
            bloomMask = max(bloomMask, clamp(core + body * 0.75, 0.0, 1.0));
          }
        }
      } else if (hzKind == 3) {
        vec2 rel = groundArena - hzPos;
        float along  = dot(rel, hzDir);
        float across = abs(dot(rel, vec2(-hzDir.y, hzDir.x)));
        if (along >= 16.0 && along <= hzLen && across <= 10.0) {
          float fadeLen = smoothstep(hzLen, hzLen * 0.28, along);
          float dash = 0.55 + 0.45 * smoothstep(-0.2, 0.4, sin(along * 0.22 - uTime * 24.0));
          float lineCore = smoothstep(2.4, 0.0, across) * (0.45 + 0.55 * prog);
          float lineHalo = smoothstep(7.5, 0.0, across) * 0.22 * prog;
          vec3 sCol = isElec ? vec3(0.32, 1.85, 2.95) : vec3(2.45, 1.35, 0.28);
          hdr += sCol * (lineCore + lineHalo) * fadeLen * dash;
          bloomMask = max(bloomMask, clamp(lineCore * fadeLen * 0.65, 0.0, 1.0));
        }
      }
    }

    if (uMoveMarkerAlpha > 0.01) {
      float dm = length(groundArena - uMoveMarkerPos);
      float targetR = mix(14.0, 4.0, 1.0 - uMoveMarkerAlpha);
      float m = (smoothstep(2.2, 0.0, abs(dm - targetR)) * 0.95 + smoothstep(2.8, 0.8, dm) * 0.72) * uMoveMarkerAlpha;
      hdr += vec3(0.28, 1.38, 0.62) * m;
      bloomMask = max(bloomMask, m * 0.65);
    }

    if (uFlashGhostAlpha > 0.01) {
      float df = length(groundArena - uFlashGhostPos);
      float expandR = mix(36.0, 10.0, uFlashGhostAlpha);
      float m = (smoothstep(3.4, 0.0, abs(df - expandR)) * 1.35 + exp(-(df * df) / 160.0) * 0.85) * uFlashGhostAlpha;
      hdr += vec3(0.32, 1.45, 2.25) * m;
      bloomMask = max(bloomMask, clamp(m, 0.0, 1.0));
    }

    if (uLolFlashAlpha > 0.01) {
      float a = uLolFlashAlpha;
      float expandR = mix(46.0, 7.0, a);
      for (int k = 0; k < 2; ++k) {
        vec2 fp = (k == 0) ? uLolFlashOriginPos : uLolFlashDestPos;
        vec2 dv = groundArena - fp;
        float df = length(dv);
        if (df < 56.0) {
          float win = smoothstep(56.0, 22.0, df);
          float ring = smoothstep(3.8, 0.0, abs(df - expandR));
          float core = exp(-(df * df) / (k == 1 ? 240.0 : 170.0)) * win;
          float armX = exp(-abs(dv.y) * 0.44) * exp(-abs(dv.x) * (0.055 + 0.04 * (1.0 - a)));
          float armY = exp(-abs(dv.x) * 0.44) * exp(-abs(dv.y) * (0.055 + 0.04 * (1.0 - a)));
          float star = (armX + armY) * smoothstep(0.15, 0.95, a) * win;
          float intensity = (ring * 1.45 + core * 1.35 + star * 1.65) * a;
          vec3 goldWhite = mix(vec3(2.35, 1.85, 0.25), vec3(2.85, 2.78, 2.10), clamp(core + star * 0.5, 0.0, 1.0));
          hdr += goldWhite * intensity;
          bloomMask = max(bloomMask, clamp(intensity * 0.85, 0.0, 1.0));
        }
      }
      float dSeg = sdSegment(groundArena, uLolFlashOriginPos, uLolFlashDestPos);
      if (dSeg < 16.0) {
        float streak = exp(-(dSeg * dSeg) / 28.0) * pow(a, 1.6);
        hdr += vec3(2.50, 2.18, 0.72) * streak * 1.45;
        bloomMask = max(bloomMask, clamp(streak, 0.0, 1.0));
      }
    }

    if (uChaosRingAlpha > 0.01) {
      float dc = length(groundArena - uChaosRingPos);
      float curR = mix(uChaosBlastRadius * 1.05, 16.0, uChaosRingAlpha);
      float ring = smoothstep(15.0, 0.0, abs(dc - curR));
      float inner = smoothstep(curR, 0.0, dc) * 0.28;
      float m = (ring * 1.55 + inner) * uChaosRingAlpha;
      hdr += mix(vec3(2.2, 0.26, 0.08), vec3(2.6, 1.25, 0.20), ring) * m;
      bloomMask = max(bloomMask, clamp(ring * uChaosRingAlpha, 0.0, 1.0));
    }

    if (uReviveAlpha > 0.01) {
      vec2 drVec = groundArena - uRevivePos;
      float dr = length(drVec);
      float expandR = mix(470.0, 18.0, uReviveAlpha);
      float shockRing = smoothstep(26.0, 0.0, abs(dr - expandR));
      float coreGlow  = exp(-(dr * dr) / 6200.0);
      float ang = atan(drVec.y, drVec.x);
      float sector = floor((ang + 3.14159265) / (6.2831853 / 10.0));
      float sectorCenter = (sector + 0.5) * (6.2831853 / 10.0) - 3.14159265;
      float stepTick = floor(uTime * 22.0);
      float zig = (valueNoise(vec2(dr * 0.065, sector * 7.3 + stepTick * 1.7)) - 0.5) * 0.30;
      float boltDist = abs(ang - (sectorCenter + zig)) * max(dr, 12.0);
      float boltMask = smoothstep(5.0, 0.7, boltDist) * smoothstep(expandR + 36.0, expandR * 0.12, dr) * step(8.0, dr);
      vec3 elecCol = mix(vec3(0.28, 1.65, 3.00), vec3(2.0, 2.6, 3.4), boltMask);
      float m = (shockRing * 1.55 + coreGlow * 1.15 + boltMask * 2.4) * uReviveAlpha;
      hdr += elecCol * m;
      bloomMask = max(bloomMask, clamp(m * 0.7, 0.0, 1.0));
    }

    if (uHeartGrabAlpha > 0.01) {
      float progress = 1.0 - uHeartGrabAlpha;
      float dg = length(groundArena - uHeartGrabPos);
      float wave1 = mix(22.0, 840.0, progress);
      float wave2 = mix(8.0,  590.0, progress);
      float ring1 = smoothstep(30.0, 0.0, abs(dg - wave1));
      float ring2 = smoothstep(20.0, 0.0, abs(dg - wave2));
      float starburst = exp(-(dg * dg) / 7200.0) * smoothstep(0.35, 1.0, uHeartGrabAlpha);
      float ang = atan(groundArena.y - uHeartGrabPos.y, groundArena.x - uHeartGrabPos.x);
      float rays = pow(0.5 + 0.5 * sin(ang * 8.0 + uTime * 4.5), 4.0) * smoothstep(wave1 + 32.0, 0.0, dg) * 0.34;
      hdr += (vec3(2.3, 1.75, 0.40) * (ring1 * 1.35 + rays + starburst * 1.60) + vec3(2.1, 0.32, 0.65) * (ring2 * 1.15)) * uHeartGrabAlpha;
      bloomMask = max(bloomMask, clamp((ring1 + ring2 + starburst) * uHeartGrabAlpha, 0.0, 1.0));
    }

    if (uHasHeart != 0) {
      float dh = length(groundArena - uHeartPos);
      if (dh < 68.0) {
        float hRad = uHeartRadius;
        hdr = mix(hdr, vec3(0.012, 0.005, 0.022), smoothstep(hRad + 16.0, hRad * 0.45, dh) * 0.84);
        float cyc1 = fract(uTime * 1.05);
        float cyc2 = fract(uTime * 1.05 + 0.50);
        float pulse1 = smoothstep(3.8, 0.0, abs(dh - (hRad * 0.55 + 46.0 * cyc1))) * (1.0 - cyc1);
        float pulse2 = smoothstep(3.4, 0.0, abs(dh - (hRad * 0.55 + 46.0 * cyc2))) * (1.0 - cyc2);
        float baseRingOuter = smoothstep(4.2, 1.6, abs(dh - hRad));
        float baseRingCore  = smoothstep(2.4, 0.0, abs(dh - hRad));
        hdr = mix(hdr, vec3(0.008, 0.004, 0.016), baseRingOuter * 0.85);
        hdr += vec3(1.85, 0.04, 0.20) * (pulse1 * 1.35 + baseRingCore * 1.35);
        hdr += vec3(1.75, 1.15, 0.16) * (pulse2 * 0.95);
        bloomMask = max(bloomMask, clamp(pulse1 + pulse2 + baseRingCore, 0.0, 1.0));
      }
    }

    vec2 dc = groundArena - uCursorPos;
    if (abs(dc.x) < 13.0 && abs(dc.y) < 13.0) {
      float r = length(dc);
      float ring = smoothstep(1.3, 0.0, abs(r - 8.5));
      float cross = ((abs(dc.x) < 1.0 && abs(dc.y) > 4.0 && abs(dc.y) < 11.5) ||
                     (abs(dc.y) < 1.0 && abs(dc.x) > 4.0 && abs(dc.x) < 11.5)) ? 1.0 : 0.0;
      float m = clamp(ring + cross, 0.0, 1.0);
      hdr = mix(hdr, vec3(1.40, 1.24, 0.42), m * 0.88);
      bloomMask = max(bloomMask, m * 0.55);
    }
  } else {
    vec2 qOut = floor(groundArena / 1.8) * 1.8;
    float grain = hashFloat(uvec3(uvec2(ivec2(qOut + 500.0)), 91u));
    float nBig  = valueNoise(qOut * 0.016 + vec2(3.2, 7.4));
    float nMid  = valueNoise(qOut * 0.045 + vec2(12.1, 4.9));
    float nFine = valueNoise(qOut * 0.16);
    float tuft  = valueNoise(floor(groundArena / 3.0) * 0.32 + vec2(5.1, 9.7));
    float shOut = clamp(0.26 + 0.44 * nMid + 0.18 * tuft + 0.12 * grain, 0.0, 1.0);
    float auxOut = clamp(0.25 + 0.58 * nFine, 0.0, 1.0);

    float distOut = max(max(-groundArena.x, groundArena.x - kArenaW),
                        max(-groundArena.y, groundArena.y - kArenaH));
    float fadeWoods = exp(-distOut / 95.0);

    vec3 outAlb;
    if (uGameMode == 1) {
      vec2 slabF = fract(groundArena / 36.0);
      bool joint = (slabF.x < 0.038 || slabF.y < 0.038);
      outAlb = mix(vec3(0.022, 0.028, 0.038), vec3(0.088, 0.098, 0.114), joint ? 0.12 : (shOut * 0.82));
    } else {
      float gust = 0.5 + 0.5 * sin(groundArena.x * 0.022 + groundArena.y * 0.032 - uTime * 1.35);
      outAlb = mix(vec3(0.016, 0.068, 0.046), vec3(0.046, 0.145, 0.072), smoothstep(0.10, 0.85, shOut));
      outAlb = mix(outAlb, vec3(0.095, 0.210, 0.092), smoothstep(0.62, 0.95, auxOut) * 0.45);
      outAlb *= (0.90 + 0.18 * gust * shOut);

      float wN = abs((groundArena.x - 492.0) + (nBig - 0.5) * 52.0);
      float wS = abs((groundArena.x - 476.0) + (nBig - 0.5) * 48.0);
      float wW = abs((groundArena.y - 274.0) + (nBig - 0.5) * 44.0);
      float wE = abs((groundArena.y - 266.0) + (nBig - 0.5) * 46.0);
      float pN = (groundArena.y < kSanctuaryCenter.y) ? wN : 999.0;
      float pS = (groundArena.y > kSanctuaryCenter.y) ? wS : 999.0;
      float pW = (groundArena.x < kSanctuaryCenter.x) ? wW : 999.0;
      float pE = (groundArena.x > kSanctuaryCenter.x) ? wE : 999.0;
      float pAny = min(min(pN, pS), min(pW, pE));
      float pathW = 28.0 + (nMid - 0.5) * 16.0;
      if (pAny < pathW) {
        float edge = clamp(pAny / pathW, 0.0, 1.0);
        float dSh = clamp(0.34 + 0.40 * (1.0 - edge) + 0.22 * grain, 0.0, 1.0);
        float dAux = clamp(0.26 + 0.65 * nFine, 0.0, 1.0);
        outAlb = mix(vec3(0.052, 0.042, 0.034), vec3(0.165, 0.122, 0.082), dSh * 0.84 + dAux * 0.16);
      }
    }

    vec2 guv = clamp(groundArena / vec2(kArenaW, kArenaH), vec2(0.0), vec2(1.0));
    float gladePool = exp(-dot((guv - vec2(0.5)) * vec2(1.15, 1.10), (guv - vec2(0.5)) * vec2(1.15, 1.10))) * fadeWoods;
    vec4 sL = texture(uLightTex, fluidUv);
    float outSun = mix(sL.r, 0.86, smoothstep(0.0, 32.0, distOut));
    float outAo  = mix(sL.a, 0.92, smoothstep(0.0, 26.0, distOut));
    vec3 brazierL = kBrazierCol * (sL.g * flickA + sL.b * flickB) * 0.92 * fadeWoods;
    vec3 woodsLight = kSkyFillCol * (0.95 + 0.35 * gladePool) * outAo * (0.35 + 0.65 * fadeWoods)
                    + kKeyLightCol * outSun * (0.65 + 0.35 * gladePool) * fadeWoods + brazierL;
    hdr = clampGroundLuminance(outAlb * woodsLight);
  }

  // Castigo [F] Acceptable Range Circle around Boss (seamless across interior + outer border!)
  if (!hitVoxel && uBossActive != 0 && (uBossExecuteReady > 0.5 || uCastigoDenyAlpha > 0.02)) {
    vec2 dB = groundArena - uBossPos;
    float rB = length(dB);
    float dRing = abs(rB - uCastigoRange);
    bool inRange = (length(uPlayerPos - uBossPos) <= uCastigoRange);
    float ang = atan(dB.y, dB.x);

    if (uBossExecuteReady > 0.5) {
      if (dRing < 10.0) {
        float dash = inRange ? 1.0 : smoothstep(-0.15, 0.25, sin(ang * 24.0 - uTime * 3.8));
        float pulse = 0.82 + 0.25 * sin(uTime * (inRange ? 14.0 : 7.0));
        float ringCore = smoothstep(3.2, 0.0, dRing) * dash;
        float ringGlow = exp(-(dRing * dRing) / 22.0) * dash * 0.55;
        vec3 cRange = inRange
          ? mix(vec3(2.45, 2.05, 0.42), vec3(3.15, 3.00, 2.15), ringCore)
          : mix(vec3(2.15, 1.15, 0.18), vec3(2.85, 0.45, 0.22), uCastigoDenyAlpha);
        hdr += cRange * (ringCore * 1.35 + ringGlow) * pulse;
        bloomMask = max(bloomMask, clamp(ringCore * 0.85, 0.0, 1.0));
      }
      float dFoot = abs(rB - 46.0);
      if (dFoot < 5.0) {
        float fRing = smoothstep(3.0, 0.0, dFoot);
        vec3 cLock = inRange ? vec3(2.85, 2.35, 0.52) : vec3(2.20, 0.72, 0.18);
        hdr += cLock * fRing * (0.85 + 0.30 * sin(uTime * 12.0));
        bloomMask = max(bloomMask, fRing * 0.85);
      }
    } else if (dRing < 6.0 && uCastigoDenyAlpha > 0.02) {
      float dash = smoothstep(0.0, 0.3, sin(ang * 24.0));
      float rLine = smoothstep(2.4, 0.0, dRing) * dash * uCastigoDenyAlpha;
      hdr += vec3(2.15, 0.55, 0.25) * rLine;
      bloomMask = max(bloomMask, rLine * 0.55);
    }
  }

  vec4 plumeDye = vec4(0.0);
  {
    vec2 plumeSuv = vec2(suv.x, suv.y + (9.5 / kArenaH) * (kCamLiftZ * baseInvD));
    float pInvD;
    vec2 plumeArena = unprojectScreenToArena(plumeSuv, pInvD);
    if (plumeArena.x >= 0.0 && plumeArena.x <= kArenaW && plumeArena.y >= 0.0 && plumeArena.y <= kArenaH) {
      vec2 pFuv = plumeArena / vec2(kArenaW, kArenaH);
      float pEdge = smoothstep(0.0, 22.0, min(min(plumeArena.x, kArenaW - plumeArena.x),
                                              min(plumeArena.y, kArenaH - plumeArena.y)));
      plumeDye = texture(uDyeTex, pFuv) * (4.0 * pEdge);
      float smokeDensity = clamp(plumeDye.a * 0.21, 0.0, 0.34);
      vec3 softFlame = flameTone(plumeDye.rgb);
      hdr = mix(hdr, vec3(0.035, 0.042, 0.055) + softFlame * 0.26, smokeDensity);
      hdr += softFlame * 0.28;
      bloomMask = max(bloomMask, clamp(max(softFlame.r, max(softFlame.g, softFlame.b)) * 0.42, 0.0, 0.68));
    }
  }
  {
    float q = suv.x * 0.90 - suv.y * 0.64;
    float al = suv.x * 0.64 + suv.y * 0.90;
    float band = sin(q * 16.0 + uTime * 0.08) + 0.55 * sin(q * 37.0 - uTime * 0.11) + 0.30 * sin(q * 71.0 + uTime * 0.14);
    float ray = smoothstep(0.55, 1.75, band) * smoothstep(1.12, 0.08, al) * smoothstep(0.92, 0.18, suv.x);
    hdr += vec3(0.75, 0.88, 0.86) * ray * 0.055 * (1.0 + clamp(plumeDye.a * 0.45, 0.0, 0.75));
  }

  if (uHasHeart != 0) {
    float hInvD;
    vec2 baseUv = projectArenaToScreenUv(uHeartPos, 2.0, hInvD);
    float dx = abs((suv.x - baseUv.x) * kArenaW / (kCamScaleX * hInvD));
    float dz = (baseUv.y - suv.y) * kArenaH / (kCamLiftZ * hInvD);
    if (dz > -4.0 && dz < 175.0 && dx < 26.0) {
      float hFade = smoothstep(-4.0, 12.0, dz) * smoothstep(175.0, 16.0, dz);
      hdr = mix(hdr, vec3(0.02, 0.006, 0.035), exp(-(dx * dx) / 130.0) * hFade * 0.44);
      float coreBeam = exp(-(dx * dx) / 16.0);
      float softBeam = exp(-(dx * dx) / 96.0);
      float shimmer = 0.85 + 0.22 * sin(dz * 0.14 - uTime * 7.2);
      hdr += mix(vec3(1.75, 0.04, 0.22), vec3(2.05, 1.45, 0.24), coreBeam) * (coreBeam * 0.52 + softBeam * 0.26) * hFade * shimmer;
      bloomMask = max(bloomMask, (coreBeam * 0.7 + softBeam * 0.3) * hFade);
    }
  }

  // Colossal Sky-to-Ground CASTIGO [F] True-Damage Smite Pillar!
  if (uCastigoBeamAlpha > 0.01) {
    float a = uCastigoBeamAlpha;
    float cInvD;
    vec2 cBaseUv = projectArenaToScreenUv(uCastigoBeamPos, 2.0, cInvD);
    float dx = (suv.x - cBaseUv.x) * kArenaW / (kCamScaleX * cInvD);
    float dz = (cBaseUv.y - suv.y) * kArenaH / (kCamLiftZ * cInvD);
    if (dz > -18.0 && dz < 560.0 && abs(dx) < 88.0) {
      float tick = floor(uTime * 38.0);
      float jag = (valueNoise(vec2(dz * 0.065 + tick * 1.9, 5.3)) - 0.5) * 14.0 * a;
      float adx = abs(dx - jag * 0.55);
      float colW = mix(14.0, 44.0, pow(a, 0.65));
      float core = smoothstep(colW * 0.36, 0.0, adx);
      float body = exp(-(adx * adx) / (colW * colW * 0.55));
      float bolt = smoothstep(3.8, 0.0, abs(dx - jag * 1.35)) * step(0.0, dz);
      float vFade = smoothstep(-18.0, 6.0, dz);
      vec3 cOuter = (uGameMode == 1) ? vec3(0.32, 1.95, 3.35) : vec3(2.65, 1.85, 0.32);
      vec3 cInner = vec3(3.40, 3.32, 2.75);
      vec3 smiteC = mix(cOuter, cInner, clamp(core + bolt * 0.65, 0.0, 1.0));
      float m = (core * 2.15 + body * 1.05 + bolt * 1.85) * a * vFade;
      hdr += smiteC * m;
      bloomMask = max(bloomMask, clamp(m * 0.75, 0.0, 1.0));
    }
  }

  gl_FragDepth = hitVoxel ? clamp((hitArena.y + 250.0) / 1000.0, 0.01, 0.98) : 0.99;
  outHdr = vec4(max(hdr, vec3(0.0)) * uHdrEncodeScale, clamp(bloomMask, 0.0, 1.0));
}
`;

// ============================================================================
// 7b. Hardware-Rasterized Upright 2.5D Entity Pass (Hero, Lancers, Heart, Braziers)
//     ZERO loops -> compiles in <15ms on Windows ANGLE/FXC & renders 10x faster!
// ============================================================================
export const ENTITY_VS = `#version 300 es
precision highp float;
precision highp int;

uniform vec4 uEntPosFace;
uniform vec4 uEntMeta;
uniform vec2 uShakeUv;
uniform float uTime;

out vec2 vLocalXZ;
out float vInvD;

const float kArenaW    = 960.0;
const float kArenaH    = 540.0;
const float kCamD0     = 1.24;
const float kCamD1     = 0.78;
const float kCamTopY   = 0.11;
const float kCamBotY   = 0.94;
const float kCamScaleX = 1.00;
const float kCamLiftZ  = 0.92;

void main() {
  int kind = int(uEntMeta.z + 0.5);
  int flags = int(uEntMeta.w + 0.5);
  vec2 corner = vec2((gl_VertexID & 1) == 0 ? -1.0 : 1.0, (gl_VertexID & 2) == 0 ? 0.0 : 1.0);
  bool isTankV = (kind == 1 && (flags & 524288) != 0);
  float halfX = (kind == 10) ? 58.0 : ((kind == 6) ? 18.5 : ((kind == 8) ? (uEntMeta.x + 3.5) : (isTankV ? 48.0 : 34.5)));
  float minZ  = (kind == 10) ? -12.0 : ((kind == 6) ? -4.5 : ((kind == 8) ? -(uEntMeta.x + 3.5) : -6.5));
  float maxZ  = (kind == 10) ? 98.0 : ((kind == 6) ? 38.5 : ((kind == 8) ?  (uEntMeta.x + 3.5) : (isTankV ? 68.0 : 50.5)));
  float lx = corner.x * halfX;
  float lz = mix(minZ, maxZ, corner.y);

  float baseZ = 0.0;
  if (kind == 10) {
    int bState = (flags >> 2) & 7;
    baseZ = (bState == 0) ? max(0.0, (1.0 - min(uEntMeta.y * 0.25, 1.0)) * 22.0) : 0.0;
  } else if (kind == 5) {
    baseZ = 6.0 + sin(uTime * 5.2) * 3.8;
  } else if (kind == 8) {
    int pk = (flags >> 2) & 15;
    bool isCoin = (pk == 1);
    float seed = uEntPosFace.w;
    baseZ = (isCoin ? 11.5 : 17.5) + sin(uTime * (isCoin ? 5.2 : 3.6) + seed * 1.37) * (isCoin ? 2.4 : 3.6);
  }
  float u = uEntPosFace.x / kArenaW;
  float v = uEntPosFace.y / kArenaH;
  float d = mix(kCamD0, kCamD1, clamp(v, -0.35, 1.35));
  float invD = 1.0 / max(d, 0.25);
  float footX = 0.5 + (u - 0.5) * (kCamScaleX * invD);
  float tNorm = (v * kCamD1) * invD;
  float footY = mix(kCamTopY, kCamBotY, tNorm) - (baseZ / kArenaH) * (kCamLiftZ * invD);

  float sx = footX + (lx * kCamScaleX * invD) / kArenaW - uShakeUv.x;
  float sy = footY - (lz * kCamLiftZ  * invD) / kArenaH - uShakeUv.y;
  float d01 = clamp((uEntPosFace.y + 250.0) / 1000.0, 0.01, 0.98);
  gl_Position = vec4(sx * 2.0 - 1.0, (1.0 - sy) * 2.0 - 1.0, d01 * 2.0 - 1.0, 1.0);
  vLocalXZ = vec2(lx, lz);
  vInvD = invD;
}
`;

export const ENTITY_FS = `#version 300 es
precision highp float;
precision highp int;
in vec2 vLocalXZ;
in float vInvD;
out vec4 outHdr;

uniform sampler2D uSpriteAlbedo;
uniform sampler2D uSpriteNormal;
uniform sampler2D uLightTex;
uniform sampler2D uVelTex;

uniform vec2 uSimDim;
uniform float uTime;
uniform float uHdrEncodeScale;
uniform float uFlashPoseAlpha;
uniform float uAtlasHeight;
uniform float uSlowActive;
uniform int uGameMode;

uniform vec4 uEntPosFace;
uniform vec4 uEntMeta;
uniform vec3 uEntDynLight;
uniform vec2 uEntDomDir;

const float kArenaW = 960.0;
const float kArenaH = 540.0;
const vec2 kToKeyLight = vec2(-0.780869, -0.624695);
const vec3 kKeyLightCol = vec3(0.95, 0.92, 0.80);
const vec3 kSkyFillCol  = vec3(0.18, 0.28, 0.38);
const vec3 kBrazierCol  = vec3(1.85, 0.64, 0.12);

uint pcgHash(uint v) {
  uint state = v * 747796405u + 2891336453u;
  uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}
float hash21(vec2 p) {
  uvec2 q = uvec2(ivec2(floor(p)) + 32768);
  return float(pcgHash(q.x ^ pcgHash(q.y))) / 4294967296.0;
}
float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
             mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
}
vec3 fireColour(float t) {
  t = clamp(t, 0.0, 1.0);
  if (t < 0.38) return mix(vec3(0.45, 0.025, 0.005), vec3(1.15, 0.34, 0.03), t / 0.38);
  if (t < 0.78) return mix(vec3(1.15, 0.34, 0.03), vec3(1.45, 0.92, 0.22), (t - 0.38) / 0.40);
  return mix(vec3(1.45, 0.92, 0.22), vec3(1.90, 1.65, 0.95), (t - 0.78) / 0.22);
}
vec2 decodeVel(vec2 rg) { return (rg - 0.5) * 84.0; }

void pickupOrbPalette(int flags, out vec3 primary, out vec3 coreCol, out vec3 rimCol) {
  int grp = flags & 3;
  int pk  = (flags >> 2) & 15;
  if (grp == 0) {
    primary = vec3(1.88, 1.32, 0.14);
    coreCol = vec3(2.90, 2.58, 1.55);
    rimCol  = vec3(2.45, 1.92, 0.36);
  } else if (grp == 1) {
    if (pk == 3) {
      primary = vec3(0.18, 1.62, 2.45);
      coreCol = vec3(2.15, 2.90, 3.20);
      rimCol  = vec3(0.55, 2.15, 2.85);
    } else if (pk == 6) {
      primary = vec3(2.25, 0.24, 0.28);
      coreCol = vec3(3.05, 1.95, 1.15);
      rimCol  = vec3(2.55, 0.62, 0.30);
    } else {
      primary = vec3(2.15, 0.72, 0.10);
      coreCol = vec3(3.05, 2.48, 1.20);
      rimCol  = vec3(2.45, 1.28, 0.26);
    }
  } else if (grp == 2) {
    if (pk == 8) {
      primary = vec3(0.75, 1.72, 2.38);
      coreCol = vec3(2.80, 2.96, 3.20);
      rimCol  = vec3(1.65, 2.42, 2.92);
    } else {
      primary = vec3(0.24, 1.52, 2.48);
      coreCol = vec3(2.30, 2.86, 3.20);
      rimCol  = vec3(0.82, 2.22, 2.95);
    }
  } else {
    if (pk == 9) {
      primary = vec3(1.48, 0.46, 2.42);
      coreCol = vec3(2.68, 2.32, 3.12);
      rimCol  = vec3(0.36, 2.35, 1.38);
    } else {
      primary = vec3(0.20, 1.95, 0.92);
      coreCol = vec3(2.10, 3.00, 2.22);
      rimCol  = vec3(0.68, 2.48, 1.48);
    }
  }
}

vec2 atlasUvAA(ivec2 cell, vec2 localTexel, float invD) {
  float w = kArenaW / (uSimDim.x * invD) * 0.85;
  vec2 fl = floor(localTexel + 0.5);
  vec2 fr = fract(localTexel + 0.5);
  fr = smoothstep(vec2(0.5 - 0.5 * w), vec2(0.5 + 0.5 * w), fr);
  vec2 pix = clamp(fl + fr - 0.5, vec2(0.5), vec2(63.5));
  return (vec2(cell * 64) + pix) / vec2(1024.0, max(uAtlasHeight, 256.0));
}

vec2 atlasBossUvAA(int band, int pose, vec2 localTexel, float invD) {
  float w = kArenaW / (uSimDim.x * invD) * 0.72;
  vec2 fl = floor(localTexel + 0.5);
  vec2 fr = fract(localTexel + 0.5);
  fr = smoothstep(vec2(0.5 - 0.5 * w), vec2(0.5 + 0.5 * w), fr);
  vec2 pix = clamp(fl + fr - 0.5, vec2(0.5), vec2(127.5));
  return (vec2(float(pose * 128), float(band * 128)) + pix) / vec2(1024.0, 256.0);
}

void main() {
  vec2 pos = uEntPosFace.xy;
  vec2 facing = uEntPosFace.zw;
  float animPhase = uEntMeta.y;
  int kind  = int(uEntMeta.z + 0.5);
  int flags = int(uEntMeta.w + 0.5);
  float lx = vLocalXZ.x;
  float lz = vLocalXZ.y;

  // --- 128x128 Epic Boss Sprite (kind == 10: IGNIS REX / VOLT-REX MK.IX!) ---
  if (kind == 10) {
    int bKind     = flags & 3;
    int bState    = (flags >> 2) & 7;
    bool isPhase2 = (flags & 32) != 0;
    bool execRdy  = (flags & 64) != 0;
    float hitFl   = float((flags >> 7) & 63) / 63.0;
    float deathP  = float((flags >> 13) & 255) / 255.0;

    const float kBossScale = 0.78;
    float fs = (facing.x >= -0.05) ? 1.0 : -1.0;
    float ftx = (lx / kBossScale) * fs;
    float tz  = (lz / kBossScale);
    if (bState == 5) {
      ftx += sin(uTime * 130.0) * 3.2 * (1.0 - deathP * 0.5);
    } else if (bState == 2) {
      ftx += sin(uTime * 72.0) * 1.1;
    }

    int band = (bKind == 2) ? 1 : 0;
    int pose = int(floor(animPhase / 6.2831853 * 4.0)) & 3;
    if (bState == 2)      pose = 4 + (int(floor(uTime * 10.0)) & 1);
    else if (bState == 3) pose = 6 + (int(floor(uTime * 12.0)) & 1);
    else if (bState == 5) pose = 6 + (int(floor(uTime * 18.0)) & 1);

    vec2 tLoc = vec2(ftx + 64.0, tz + 14.0);
    if (tLoc.x < 0.5 || tLoc.x > 127.5 || tLoc.y < 0.5 || tLoc.y > 127.5) discard;

    vec2 uv = atlasBossUvAA(band, pose, tLoc, vInvD);
    vec4 sA = textureLod(uSpriteAlbedo, uv, 0.0);
    if (sA.a <= 0.32) discard;

    vec4 sN = textureLod(uSpriteNormal, uv, 0.0);
    sA.rgb *= sA.rgb;
    vec3 nrm = vec3((sN.xy * 2.0 - 1.0) * vec2(fs, 1.0), 0.0);
    nrm.z = sqrt(max(0.0, 1.0 - dot(nrm.xy, nrm.xy)));
    float emM = sN.z;
    float mTag = sN.w;

    if (bState == 5) {
      float nD = valueNoise(tLoc * 0.22 + vec2(3.7, -uTime * 6.0));
      float cut = smoothstep(0.18, 0.94, deathP);
      if (nD < cut) discard;
      float edge = 1.0 - smoothstep(0.0, 0.25, nD - cut);
      vec3 smiteCol = mix(vec3(2.85, 2.30, 0.55), vec3(3.35, 3.25, 2.75), edge);
      vec3 col = mix(sA.rgb, smiteCol, clamp(0.42 + edge * 0.85, 0.0, 1.0));
      outHdr = vec4(max(col, vec3(0.0)) * uHdrEncodeScale, clamp(max(emM, 0.55 + edge), 0.0, 1.0));
      return;
    }

    if (mTag < 0.08) {
      outHdr = vec4(sA.rgb * uHdrEncodeScale, 0.0);
      return;
    }

    if (execRdy) {
      float pulse = 0.5 + 0.5 * sin(uTime * 12.0 + tLoc.y * 0.14);
      float rim = smoothstep(0.45, 0.92, 1.0 - nrm.z);
      sA.rgb = mix(sA.rgb, vec3(2.45, 1.88, 0.36), rim * (0.35 + 0.45 * pulse));
      emM = max(emM, rim * (0.45 + 0.45 * pulse));
    } else if (isPhase2) {
      float rim = smoothstep(0.55, 0.94, 1.0 - nrm.z);
      vec3 p2Col = (band == 1) ? vec3(0.32, 1.65, 2.95) : vec3(2.35, 0.45, 0.12);
      sA.rgb = mix(sA.rgb, p2Col, rim * 0.55);
      emM = max(emM, rim * 0.50);
    }

    if (hitFl > 0.04) {
      sA.rgb = mix(sA.rgb, vec3(2.85, 2.65, 2.15), hitFl * 0.72);
      emM = max(emM, hitFl * 0.85);
    }

    if (mTag >= 0.96 && emM > 0.20) {
      outHdr = vec4(max(sA.rgb, vec3(0.0)) * uHdrEncodeScale, clamp(emM, 0.0, 1.0));
      return;
    }

    vec2 footUvL = clamp(pos / vec2(kArenaW, kArenaH), vec2(0.002), vec2(0.998));
    vec4 staticLight = texture(uLightTex, footUvL);
    float flickA = 0.90 + 0.14 * sin(uTime * 11.5) + 0.06 * sin(uTime * 23.0);
    float flickB = 0.90 + 0.14 * sin(uTime * 10.2 + 2.1) + 0.06 * cos(uTime * 21.5);
    vec3 keyDir = normalize(vec3(kToKeyLight.x, -kToKeyLight.y, 0.68));
    float celKey = floor(clamp(dot(nrm, keyDir) * 0.5 + 0.5, 0.0, 1.0) * 4.0 + 0.5) / 4.0;
    vec3 dynDir3 = normalize(vec3(uEntDomDir.x, -uEntDomDir.y, 0.45));
    float dynDot = 0.35 + 0.65 * max(dot(nrm, dynDir3), 0.0);
    vec3 brazierL = (uGameMode == 1)
      ? (vec3(0.32, 1.05, 2.05) * staticLight.g * flickA + vec3(1.80, 0.92, 0.18) * staticLight.b * flickB) * 0.65
      : (kBrazierCol * (staticLight.g * flickA + staticLight.b * flickB) * 0.65);
    vec3 ambL = kSkyFillCol * 1.45 + kKeyLightCol * celKey * mix(0.42, 0.88, staticLight.r) + brazierL;
    vec3 totalL = clamp(ambL, vec3(0.36), vec3(1.12)) + min(uEntDynLight * 0.42 * dynDot, vec3(0.85));

    vec3 specCol = vec3(0.0);
    if (mTag > 0.42 && mTag < 0.88) {
      vec3 halfV = normalize(keyDir + vec3(0.0, 0.0, 1.0));
      float sp = pow(max(0.0, dot(nrm, halfV)), 12.0);
      specCol = mix(vec3(0.75, 0.85, 0.98), vec3(1.0, 0.82, 0.38), step(0.65, mTag)) * sp * 0.48;
    }
    float rimMask = smoothstep(0.50, 0.96, 1.0 - nrm.z) * smoothstep(-0.15, 0.65, nrm.y - nrm.x * 0.45);
    vec3 rimCol = (band == 1) ? vec3(0.38, 0.96, 1.45) : vec3(1.15, 0.48, 0.16);
    vec3 lit = sA.rgb * totalL + specCol + rimCol * rimMask * 0.48 + sA.rgb * emM * 1.65;
    outHdr = vec4(max(lit, vec3(0.0)) * uHdrEncodeScale, clamp(emM, 0.0, 1.0));
    return;
  }

  // --- Floating 2.5D Volumetric Pickup Orb (kind == 8, shared in Classic & Cortocircuito!) ---
  if (kind == 8) {
    float remain = facing.x - animPhase;
    if (remain < 3.0 && sin(uTime * 22.0) < -0.25) discard;
    int pk = (flags >> 2) & 15;
    bool isCoin = (pk == 1);
    bool isJackpot = (pk == 2);
    float seed = facing.y;
    float rad = max(uEntMeta.x, 4.0);
    vec2 d = vec2(lx, -lz);
    float rSq = dot(d, d);
    if (rSq > (rad + 1.5) * (rad + 1.5)) discard;
    float r = sqrt(rSq);
    float rNorm = r / rad;
    float sphereAlpha = smoothstep(1.03, 0.85, rNorm);
    if (sphereAlpha < 0.15) discard;

    vec3 primary, coreCol, rimCol;
    pickupOrbPalette(flags, primary, coreCol, rimCol);

    float nz = sqrt(max(0.0, 1.0 - min(rNorm * rNorm, 0.999)));
    vec3 N = normalize(vec3(d.x / rad, -d.y / rad, nz));
    float ang = atan(d.y, d.x);
    float swirl = valueNoise(vec2(ang * 2.5 + uTime * 2.8 + seed, rNorm * 4.5 - uTime * 2.2)) * 0.60
                + valueNoise(vec2(d.x * 0.24 - uTime * 1.8, d.y * 0.24 + uTime * 1.5)) * 0.40;
    float pulse = 0.88 + 0.16 * sin(uTime * 5.5 + seed * 2.1);

    float coreGlow = exp(-(rNorm * rNorm) * (isCoin ? 2.6 : 3.4)) * (0.72 + 0.45 * swirl);
    float fresnel  = pow(1.0 - nz, 2.35);
    float spec     = pow(max(dot(N, normalize(vec3(-0.46, 0.56, 0.68))), 0.0), 26.0);
    float darkEdge = smoothstep(0.76, 1.00, rNorm) * 0.45;

    vec3 shellBase = mix(vec3(0.025, 0.035, 0.055), primary * 0.42, 0.35 + 0.65 * swirl);
    vec3 col = shellBase * (1.0 - darkEdge)
             + primary * (0.45 + 0.72 * swirl) * (0.45 + 0.55 * nz) * pulse
             + coreCol * coreGlow * 0.92
             + rimCol  * fresnel * 1.35
             + vec3(2.85, 2.90, 2.95) * spec * 1.25;

    if (isJackpot) {
      float rot = uTime * 1.8;
      float cr = cos(rot), sr = sin(rot);
      vec2 rd = vec2(d.x * cr - d.y * sr, d.x * sr + d.y * cr);
      float star = exp(-abs(rd.y) * 0.85) * exp(-abs(rd.x) * 0.16)
                 + exp(-abs(rd.x) * 0.85) * exp(-abs(rd.y) * 0.16);
      col += coreCol * star * 0.95 * nz;
    }

    float orbEm = clamp(0.45 + coreGlow * 0.65 + fresnel * 0.55 + spec * 0.4, 0.0, 1.0);
    outHdr = vec4(max(col, vec3(0.0)) * uHdrEncodeScale, orbEm);
    return;
  }

  if (kind == 6) {
    vec4 outC = vec4(0.0);
    float bEm = 0.0;
    vec2 tLoc = vec2(lx / 0.85 + 32.0, lz / 0.85 + 8.0);
    int bCol = (uGameMode == 1) ? 9 : 8;
    float maxY = (uGameMode == 1) ? 48.0 : 34.0;
    if (tLoc.x >= 1.0 && tLoc.x <= 63.0 && tLoc.y >= 1.0 && tLoc.y <= maxY) {
      vec2 uv = atlasUvAA(ivec2(bCol, 6), tLoc, vInvD);
      vec4 sA = textureLod(uSpriteAlbedo, uv, 0.0);
      if (sA.a > 0.35) {
        vec4 sN = textureLod(uSpriteNormal, uv, 0.0);
        sA.rgb *= sA.rgb;
        vec3 nrm = normalize(vec3(sN.xy * 2.0 - 1.0, 0.6));
        float key = 0.55 + 0.45 * clamp(dot(nrm, normalize(vec3(-0.6, 0.6, 0.5))), 0.0, 1.0);
        vec3 accent = (uGameMode == 1) ? vec3(0.32, 1.10, 2.05) : kBrazierCol;
        outC = vec4(sA.rgb * (kSkyFillCol + accent * 0.45 * key) + sA.rgb * sN.z * 1.45, sA.a);
        bEm = sN.z;
      }
    }
    if (uGameMode == 1) {
      // Crackling Tesla corona sparks above the terminal sphere
      if (lz >= 23.0 && lz <= 36.0 && abs(lx) < 12.0) {
        vec2 dp = vec2(lx, lz - 28.5);
        float r = length(dp);
        float ang = atan(dp.y, dp.x);
        float tick = floor(uTime * 18.0 + float(flags) * 3.0);
        float nArc = abs(valueNoise(vec2(ang * 3.5 + tick * 2.1, r * 0.35)) - 0.5);
        float bolt = smoothstep(0.055, 0.008, nArc) * smoothstep(11.0, 3.0, r) * step(2.2, r);
        if (bolt > 0.12) {
          vec3 ac = ((flags & 1) == 0) ? vec3(0.35, 1.65, 3.05) : vec3(2.45, 1.45, 0.25);
          outC = vec4(ac * (0.85 + bolt * 1.25), 1.0);
          bEm = 1.0;
        }
      }
    } else if (lz >= 10.0 && lz <= 31.0 && abs(lx) < 11.0) {
      float px = floor(lx / 1.35 + 0.5) * 1.35;
      float pz = floor((lz - 12.0) / 1.35 + 0.5) * 1.35;
      float h = pz / 16.5;
      if (h >= -0.1 && h <= 1.08) {
        float tStep = floor(uTime * 18.0) / 18.0;
        float rise = pz * 0.22 - tStep * 9.0 + float(flags) * 5.7;
        float sway = sin(pz * 0.16 - tStep * 7.5 + float(flags) * 2.1) * (0.9 + 2.4 * max(h, 0.0));
        float n = valueNoise(vec2((px - sway) * 0.28, rise)) * 0.7 + valueNoise(vec2((px - sway) * 0.55 + 3.1, rise * 1.8)) * 0.3;
        float w = 7.2 * pow(max(0.0, 1.0 - max(h, 0.0) * 0.92), 0.76);
        float d = (1.0 - abs(px - sway) / max(w, 0.5)) * smoothstep(-0.15, 0.08, h) - max(h, 0.0) * 0.28 + (n - 0.5) * (0.28 + 0.42 * max(h, 0.0));
        if (d > 0.10) {
          float temp = clamp((d - 0.10) * 1.35, 0.0, 1.0);
          outC = vec4(fireColour(temp) * (1.20 + 0.85 * temp), 1.0);
          bEm = 1.0;
        }
      }
    }
    if (outC.a < 0.35) discard;
    outHdr = vec4(max(outC.rgb, vec3(0.0)) * uHdrEncodeScale, clamp(bEm, 0.0, 1.0));
    return;
  }

  bool isTank = (kind == 1 && (flags & 524288) != 0);
  float kTexScale = isTank ? (0.86 * 1.34) : 0.86;
  float tx = lx / kTexScale;
  float tz = lz / kTexScale;
  vec3 nrm = vec3(0.0, 0.0, 1.0);
  float emMask = 0.0;
  float matTag = 0.5;
  vec4 alb = vec4(0.0);

  if (kind == 5) {
    int spinF = int(floor(uTime * 6.5)) & 7;
    float beat = 1.0 + 0.09 * pow(max(0.0, sin(uTime * 6.5)), 2.0);
    vec2 tLoc = vec2(tx / beat + 32.0, (tz - 24.0) / beat + 32.0);
    if (tLoc.x >= 1.0 && tLoc.x <= 63.0 && tLoc.y >= 1.0 && tLoc.y <= 63.0) {
      vec2 uv = atlasUvAA(ivec2(spinF, 6), tLoc, vInvD);
      alb = textureLod(uSpriteAlbedo, uv, 0.0);
      vec4 nm = textureLod(uSpriteNormal, uv, 0.0);
      alb.rgb *= alb.rgb;
      nrm.xy = nm.xy * 2.0 - 1.0;
      nrm.z = sqrt(max(0.0, 1.0 - dot(nrm.xy, nrm.xy)));
      emMask = nm.z;
      matTag = nm.w;
    }
    float a0 = uTime * 3.4;
    vec2 sp0 = vec2(cos(a0) * 19.5, 24.0 + sin(a0) * 7.5);
    float dSh0 = abs(tx - sp0.x) + abs(tz - sp0.y) * 0.72;
    if (dSh0 < 3.4) {
      bool rim = (dSh0 > 2.2);
      alb = vec4(rim ? vec3(0.01, 0.005, 0.015) : vec3(1.15, 0.04, 0.16), 1.0);
      emMask = rim ? 0.0 : 1.0;
      matTag = rim ? 0.0 : 1.0;
    }
    vec2 sp1 = vec2(-cos(a0) * 19.5, 24.0 - sin(a0) * 7.5);
    float dSh1 = abs(tx - sp1.x) + abs(tz - sp1.y) * 0.72;
    if (dSh1 < 3.4) {
      bool rim = (dSh1 > 2.2);
      alb = vec4(rim ? vec3(0.01, 0.005, 0.015) : vec3(1.15, 0.04, 0.16), 1.0);
      emMask = rim ? 0.0 : 1.0;
      matTag = rim ? 0.0 : 1.0;
    }
    if (alb.a < 0.35) discard;
    if (matTag < 0.08) {
      outHdr = vec4(alb.rgb * uHdrEncodeScale, 0.0);
      return;
    }
    vec3 keyD = normalize(vec3(-0.55, 0.65, 0.52));
    float spec = pow(max(0.0, dot(nrm, keyD)), 6.0);
    vec3 litH = alb.rgb * (0.95 + 0.85 * emMask) + vec3(1.5, 1.0, 1.1) * spec * 0.55;
    outHdr = vec4(max(litH, vec3(0.0)) * uHdrEncodeScale, clamp(max(0.75, emMask), 0.0, 1.0));
    return;
  }

  float fs = (facing.x >= -0.05) ? 1.0 : -1.0;
  float ftx = tx * fs;
  int runFr = int(floor(animPhase / 6.2831853 * 8.0)) & 7;
  bool isHero = (kind == 0);
  bool isBackFacing = (facing.y < -0.35);
  bool isDying = (!isHero && (flags & 512) != 0);
  bool isHitStopped = (isDying && (flags & 262144) != 0);
  float deathT = isDying ? (float((flags >> 10) & 255) / 255.0) : 0.0;
  if (isHitStopped) {
    ftx += sin(uTime * 420.0 + animPhase) * 1.45;
  } else if (isDying) {
    float recoil = sin(min(deathT / 0.38, 1.0) * 1.5708);
    float shiver = sin(deathT * 92.0) * (1.8 * (1.0 - deathT));
    ftx -= recoil * max(tz, 0.0) * 0.22 - shiver;
    float joltY = (deathT < 0.28) ? (-sin(deathT / 0.28 * 3.14159) * 2.4) : ((deathT - 0.28) * 3.2);
    tz -= joltY;
  }

  ivec2 cell = ivec2(0, 0);
  if (isHero) {
    bool casting = (flags & 1) != 0;
    int castSkill = (flags >> 2) & 3;
    int castProg  = (flags >> 4) & 15;
    bool moving   = (flags & 256) != 0;

    float ax = abs(facing.x);
    float fy = facing.y;
    int view5 = 1;
    if (fy > 0.78 && ax < 0.45)       view5 = 0;
    else if (fy < -0.78 && ax < 0.45) view5 = 4;
    else if (abs(fy) < 0.30)          view5 = 2;
    else if (fy < 0.0)                view5 = 3;

    if (uFlashPoseAlpha > 0.60) {
      int ffr = clamp(int((1.0 - uFlashPoseAlpha) * 7.5), 0, 2);
      cell = ivec2(13 + ffr, 2);
    } else if (casting && castSkill == 3) {
      cell = ivec2(9 + min(3, castProg / 4), 2);
    } else if (casting) {
      cell = ivec2((isBackFacing ? 3 : 0) + min(2, castProg / 5), 2);
    } else if (!moving) {
      int ifr = int(floor(uTime * 4.5)) & 3;
      cell = ivec2((isBackFacing ? 12 : 8) + ifr, 1);
    } else {
      if (view5 == 0)      cell = ivec2(runFr, 7);
      else if (view5 == 4) cell = ivec2(8 + runFr, 7);
      else if (view5 == 2) cell = ivec2(8 + runFr, 0);
      else if (view5 == 3) cell = ivec2(runFr, 1);
      else                 cell = ivec2(runFr, 0);
    }
  } else {
    int variant = flags & 3;
    if (variant > 2) variant = 0;
    if (uGameMode == 1) {
      if (isDying && deathT < 0.74) {
        int xFr = int(floor(deathT * 24.0)) & 7;
        cell = ivec2(xFr + (isBackFacing ? 8 : 0), 3);
      } else {
        cell = ivec2(runFr + (isBackFacing ? 8 : 0), variant);
      }
    } else {
      cell = ivec2(runFr + (isBackFacing ? 8 : 0), 3 + variant);
    }
  }

  if (isHero && !isBackFacing) {
    vec2 fuv = clamp(pos / vec2(kArenaW, kArenaH), vec2(0.002), vec2(0.998));
    vec2 fVel = decodeVel(texture(uVelTex, fuv).rg);
    float windPush = clamp((fVel.x * fs * 0.45) - (facing.x * fs * 2.5), -9.0, 12.0);
    if (tz > 2.5 && tz < 22.0) {
      float tC = clamp((22.0 - tz) / 19.5, 0.0, 1.0);
      float flutter = sin(uTime * 10.0 + tz * 0.45) * (1.2 + 1.8 * tC);
      float cx = -5.5 - (3.5 + max(0.0, windPush)) * tC * tC + flutter * tC;
      float hw = mix(4.2, 6.8, tC);
      float distC = abs(ftx - cx);
      if (distC < hw + 1.1) {
        bool isOut = (distC >= hw || tz < 3.6);
        bool isHem = (!isOut && tz < 5.2);
        alb = vec4(isOut ? vec3(0.008, 0.014, 0.026)
                         : (isHem ? vec3(0.68, 0.42, 0.068) : vec3(0.024, 0.075, 0.28)),
                   isOut ? 0.94 : 1.0);
        nrm = normalize(vec3(-0.35 * fs, 0.25, 0.90));
        emMask = 0.0;
        matTag = isOut ? 0.0 : (isHem ? 0.75 : 0.25);
      }
    }
  }

  bool spearBehind = (!isHero && uGameMode == 0 && facing.y < -0.35);
  if (spearBehind) {
    vec2 spDir = normalize(vec2(abs(facing.x) + 0.40, -facing.y * 0.48));
    vec2 spP = vec2(ftx - 3.0, tz - 17.5);
    float along = dot(spP, spDir);
    float across = abs(dot(spP, vec2(-spDir.y, spDir.x)));
    if (along > -16.0 && along < 32.0) {
      float hw = (along < 21.0) ? 1.05 : max(0.0, (32.0 - along) * 0.28);
      if (across < hw + 1.05 && along > -15.0) {
        bool inside = (across < hw);
        vec3 sCol = !inside ? vec3(0.018, 0.005, 0.008)
                  : (along < 21.0 ? ((along > 18.0) ? vec3(0.65, 0.03, 0.04) : vec3(0.18, 0.11, 0.07))
                                  : ((across < 0.75) ? vec3(0.92, 0.94, 0.98) : vec3(0.68, 0.44, 0.18)));
        alb = vec4(sCol, 1.0);
        nrm = vec3(0.0, 0.45, 0.89);
        emMask = (inside && along > 21.0) ? 0.48 : 0.0;
        matTag = inside ? 0.50 : 0.0;
      }
    }
  }

  vec2 tLoc = vec2(ftx + 32.0, tz + 8.0);
  if (tLoc.x >= 0.5 && tLoc.x <= 63.5 && tLoc.y >= 0.5 && tLoc.y <= 63.5) {
    vec2 uv = atlasUvAA(cell, tLoc, vInvD);
    vec4 sA = textureLod(uSpriteAlbedo, uv, 0.0);
    if (sA.a > 0.32) {
      vec4 sN = textureLod(uSpriteNormal, uv, 0.0);
      sA.rgb *= sA.rgb;
      alb = sA;
      nrm.xy = (sN.xy * 2.0 - 1.0) * vec2(fs, 1.0);
      nrm.z = sqrt(max(0.0, 1.0 - dot(nrm.xy, nrm.xy)));
      emMask = sN.z;
      matTag = sN.w;
    }
  }

  if (!isHero && uGameMode == 0 && !spearBehind) {
    vec2 spDir = normalize(vec2(abs(facing.x) + 0.42, -facing.y * 0.48));
    vec2 spP = vec2(ftx - 3.5, tz - 17.5);
    float along = dot(spP, spDir);
    float across = abs(dot(spP, vec2(-spDir.y, spDir.x)));
    if (along > -16.0 && along < 32.0) {
      float hw = (along < 21.0) ? 1.05 : max(0.0, (32.0 - along) * 0.28);
      if (across < hw + 1.05 && along > -15.0) {
        bool inside = (across < hw);
        vec3 sCol = !inside ? vec3(0.018, 0.005, 0.008)
                  : (along < 21.0 ? ((along > 18.0) ? vec3(0.68, 0.03, 0.04) : vec3(0.20, 0.12, 0.07))
                                  : ((across < 0.80) ? vec3(0.95, 0.96, 1.0) : vec3(0.75, 0.46, 0.16)));
        alb = vec4(sCol, 1.0);
        nrm = vec3(0.0, 0.48, 0.88);
        emMask = (inside && along > 21.0) ? 0.55 : 0.0;
        matTag = inside ? 0.50 : 0.0;
      }
    }
    vec2 penBase = vec2(3.5, 17.5) + spDir * 19.0;
    vec2 pp = vec2(ftx, tz) - penBase;
    if (pp.x < 0.5 && pp.x > -7.5 && pp.y < 1.5 && pp.y > -5.0) {
      float ribbonY = -1.2 + sin(uTime * 12.0 + animPhase + pp.x * 0.6) * 1.1;
      if (abs(pp.y - ribbonY) < 1.25) {
        alb = vec4(vec3(0.62, 0.025, 0.04), 1.0);
        emMask = 0.0;
        matTag = 0.25;
      }
    }
  } else if (isHero && (flags & 1) != 0 && (((flags >> 2) & 3) <= 2)) {
    vec2 aimDir = normalize(vec2(abs(facing.x) + 0.35, -facing.y * 0.52));
    vec2 handP = vec2(7.5, 22.0) + aimDir * 7.8;
    float dHand = length(vec2(ftx, tz) - handP);
    if (dHand < 4.5) {
      float g = smoothstep(4.5, 0.8, dHand);
      alb.rgb = mix(alb.rgb, vec3(1.85, 0.82, 0.14), g);
      alb.a = max(alb.a, g);
      emMask = max(emMask, g);
      matTag = 1.0;
    }
  }

  if (isTank && !isDying && alb.a > 0.32 && matTag >= 0.08) {
    int liveHp = (flags >> 10) & 3;
    float liveHitFlash = float((flags >> 14) & 15) / 15.0;
    if (uGameMode == 1) {
      if (matTag > 0.42 && matTag < 0.88) {
        alb.rgb = mix(alb.rgb * vec3(0.46, 0.50, 0.58), vec3(0.76, 0.48, 0.06), 0.34);
      } else {
        alb.rgb = mix(alb.rgb * vec3(0.54, 0.52, 0.60), vec3(0.14, 0.16, 0.22), 0.28);
      }
      if (liveHp == 1) {
        float warnP = 0.5 + 0.5 * sin(uTime * 22.0 + animPhase);
        alb.rgb = mix(alb.rgb, vec3(1.65, 0.68, 0.14), warnP * 0.38);
        emMask = max(emMask, warnP * 0.52);
      }
    } else {
      if (matTag > 0.42 && matTag < 0.88) {
        alb.rgb = mix(alb.rgb * vec3(0.48, 0.42, 0.46), vec3(0.86, 0.44, 0.10), 0.30);
      } else {
        alb.rgb = mix(alb.rgb * vec3(0.52, 0.36, 0.38), vec3(0.16, 0.05, 0.06), 0.26);
      }
      if (liveHp == 1) {
        float warnP = 0.5 + 0.5 * sin(uTime * 22.0 + animPhase);
        alb.rgb = mix(alb.rgb, vec3(1.85, 0.38, 0.10), warnP * 0.42);
        emMask = max(emMask, warnP * 0.58);
      }
    }
    if (liveHitFlash > 0.02) {
      vec3 hitC = (uGameMode == 1) ? vec3(1.45, 2.75, 3.35) : vec3(2.95, 2.45, 1.45);
      alb.rgb = mix(alb.rgb, hitC, liveHitFlash * 0.82);
      emMask = max(emMask, liveHitFlash * 0.92);
      if (liveHitFlash > 0.45) matTag = 1.0;
    }
  }

  if (isHitStopped && alb.a > 0.32) {
    vec3 flashCol = (uGameMode == 1)
      ? vec3(1.65, 2.95, 3.60)
      : vec3(3.35, 2.85, 1.95);
    alb.rgb = mix(alb.rgb, flashCol, 0.88);
    emMask = 1.0;
    matTag = 1.0;
  } else if (isDying && alb.a > 0.32) {
    float seedF = float((flags >> 2) & 63);
    vec2 torsoRel = vec2(tx, tz - 19.0);
    float coreBias = 1.0 - clamp(length(torsoRel) / 24.0, 0.0, 1.0);
    float burnN = valueNoise(vec2(ftx + 32.0, tz + 8.0) * 0.30 + vec2(seedF * 5.7, 2.3)) * 0.66 + coreBias * 0.34;
    if (uGameMode == 1) {
      if (deathT < 0.74) {
        // High-contrast electric X-ray internal circuits strobe!
        float boost = (mod(floor(deathT * 24.0), 2.0) < 0.5) ? 1.75 : 1.50;
        alb.rgb *= boost;
        emMask = max(emMask, 0.85);
        matTag = 1.0;
      } else {
        float dis = smoothstep(0.74, 0.98, deathT);
        if (burnN < dis) {
          alb = vec4(0.0);
        } else {
          alb.rgb = mix(vec3(0.02, 0.025, 0.035), vec3(0.32, 1.55, 2.65), 1.0 - smoothstep(0.0, 0.25, burnN - dis));
          emMask = max(emMask, 0.75);
          matTag = 1.0;
        }
      }
    } else {
      float dissolve = smoothstep(0.06, 0.90, deathT);
      if (burnN < dissolve) {
        alb = vec4(0.0);
      } else {
        float hitFlash = smoothstep(0.24, 0.0, deathT);
        float edgeBand = 1.0 - smoothstep(0.0, 0.30, burnN - dissolve);
        float charAmt = smoothstep(0.10, 0.62, deathT);
        vec3 charred = mix(alb.rgb, vec3(0.025, 0.018, 0.020), charAmt * 0.84);
        vec3 edgeFire = fireColour(clamp(0.48 + 0.52 * edgeBand, 0.0, 1.0)) * (1.70 + 0.95 * edgeBand);
        vec3 col = mix(charred, edgeFire, edgeBand * smoothstep(0.02, 0.22, deathT));
        col = mix(col, vec3(3.05, 2.45, 1.35), hitFlash * 0.92);
        alb.rgb = col;
        emMask = max(emMask, max(hitFlash, edgeBand * smoothstep(0.02, 0.22, deathT)));
        if (hitFlash > 0.22 || edgeBand > 0.30) matTag = 1.0;
      }
    }
  }

  if (alb.a < 0.35) discard;

  if (matTag < 0.08) {
    outHdr = vec4(alb.rgb * uHdrEncodeScale, 0.0);
    return;
  }
  if (matTag >= 0.96 && emMask > 0.20) {
    outHdr = vec4(max(alb.rgb, vec3(0.0)) * uHdrEncodeScale, clamp(emMask, 0.0, 1.0));
    return;
  }

  vec2 footUvL = clamp(pos / vec2(kArenaW, kArenaH), vec2(0.002), vec2(0.998));
  vec4 staticLight = texture(uLightTex, footUvL);
  float flickA = 0.90 + 0.14 * sin(uTime * 11.5) + 0.06 * sin(uTime * 23.0);
  float flickB = 0.90 + 0.14 * sin(uTime * 10.2 + 2.1) + 0.06 * cos(uTime * 21.5);

  vec3 keyDir = normalize(vec3(kToKeyLight.x, -kToKeyLight.y, 0.68));
  float ndl = clamp(dot(nrm, keyDir) * 0.5 + 0.5, 0.0, 1.0);
  float celKey = floor(ndl * 4.0 + 0.5) / 4.0;
  vec3 dynDir3 = normalize(vec3(uEntDomDir.x, -uEntDomDir.y, 0.45));
  float dynDot = 0.35 + 0.65 * max(dot(nrm, dynDir3), 0.0);

  vec3 brazierL = (uGameMode == 1)
    ? (vec3(0.32, 1.05, 2.05) * staticLight.g * flickA + vec3(1.80, 0.92, 0.18) * staticLight.b * flickB) * 0.65
    : (kBrazierCol * (staticLight.g * flickA + staticLight.b * flickB) * 0.65);
  vec3 ambL = kSkyFillCol * 1.40 + kKeyLightCol * celKey * mix(0.38, 0.84, staticLight.r) + brazierL;
  vec3 totalL = clamp(ambL, vec3(0.32), vec3(1.06)) + min(uEntDynLight * 0.38 * dynDot, vec3(0.75));

  vec3 specCol = vec3(0.0);
  if (matTag > 0.42 && matTag < 0.88) {
    vec3 halfV = normalize(keyDir + vec3(0.0, 0.0, 1.0));
    float sp = pow(max(0.0, dot(nrm, halfV)), 12.0);
    specCol = mix(vec3(0.75, 0.85, 0.98), vec3(1.0, 0.82, 0.38), step(0.65, matTag)) * sp * 0.42;
  }

  float rimMask = smoothstep(0.50, 0.96, 1.0 - nrm.z) * smoothstep(-0.15, 0.65, nrm.y - nrm.x * 0.45);
  vec3 rimCol = isHero ? vec3(0.36, 0.72, 1.00)
                       : ((uSlowActive > 0.5) ? vec3(0.42, 1.35, 2.15)
                          : ((uGameMode == 1) ? vec3(0.38, 0.96, 1.25) : vec3(0.95, 0.42, 0.16)));
  vec3 lit = alb.rgb * totalL + specCol + rimCol * rimMask * ((uSlowActive > 0.5 && !isHero) ? 0.68 : 0.38) + alb.rgb * emMask * 1.65;
  if (!isHero && uSlowActive > 0.5) {
    lit = mix(lit, vec3(0.32, 0.78, 1.15), 0.18);
  }
  float outEm = emMask;

  if (isHero && (flags & 512) != 0) {
    float blinkOn = step(0.0, sin(uTime * 42.0));
    if (blinkOn < 0.5) {
      lit = mix(lit, vec3(0.42, 1.65, 2.55), 0.62);
      outEm = max(emMask, 0.65);
    } else {
      lit = mix(lit, vec3(1.85, 2.15, 2.45), 0.32);
      outEm = max(emMask, 0.85);
    }
  } else if (isHero && (flags & 2) != 0) {
    lit = mix(lit, vec3(1.55, 1.32, 0.36), 0.34);
    outEm = max(emMask, 0.95);
  }
  outHdr = vec4(max(lit, vec3(0.0)) * uHdrEncodeScale, clamp(outEm, 0.0, 1.0));
}
`;

// ============================================================================
// 7c. Hardware-Rasterized Additive 2.5D VFX Quads (Fireballs, Dying Blasts, F Flash, Shield)
//     ZERO loops -> compiles in <10ms on Windows ANGLE/FXC!
// ============================================================================
export const VFX_QUAD_VS = `#version 300 es
precision highp float;
precision highp int;

uniform int uVfxKind;
uniform vec4 uVfxPosZRad;
uniform vec4 uVfxParam;
uniform vec2 uShakeUv;

out vec2 vLocalPx;

const float kArenaW    = 960.0;
const float kArenaH    = 540.0;
const float kCamD0     = 1.24;
const float kCamD1     = 0.78;
const float kCamTopY   = 0.11;
const float kCamBotY   = 0.94;
const float kCamScaleX = 1.00;
const float kCamLiftZ  = 0.92;

vec2 projArena(vec2 pos, float z, out float invD) {
  float u = pos.x / kArenaW;
  float v = pos.y / kArenaH;
  float d = mix(kCamD0, kCamD1, clamp(v, -0.35, 1.35));
  invD = 1.0 / max(d, 0.25);
  float cx = 0.5 + (u - 0.5) * (kCamScaleX * invD);
  float tNorm = (v * kCamD1) * invD;
  float cy = mix(kCamTopY, kCamBotY, tNorm) - (z / kArenaH) * (kCamLiftZ * invD);
  return vec2(cx, cy);
}

void main() {
  vec2 corner = vec2((gl_VertexID & 1) == 0 ? -1.0 : 1.0, (gl_VertexID & 2) == 0 ? -1.0 : 1.0);

  if (uVfxKind == 7) {
    // High-voltage chain lightning arc ribbon from uVfxPosZRad.xy -> uVfxParam.xy!
    float inv0, inv1;
    vec2 u0 = projArena(uVfxPosZRad.xy, 16.0, inv0);
    vec2 u1 = projArena(uVfxParam.xy,   16.0, inv1);
    vec2 seg = u1 - u0;
    float segLen = max(length(seg), 1e-4);
    vec2 dir = seg / segLen;
    vec2 perp = vec2(-dir.y, dir.x);
    float t = corner.x * 0.5 + 0.5;
    float padW = 0.022;
    vec2 suv = mix(u0, u1, t) + perp * (corner.y * padW) - uShakeUv;
    gl_Position = vec4(suv.x * 2.0 - 1.0, (1.0 - suv.y) * 2.0 - 1.0, 0.0, 1.0);
    vLocalPx = vec2(t, corner.y);
    return;
  }

  float invD;
  vec2 cUv = projArena(uVfxPosZRad.xy, uVfxPosZRad.z, invD);
  vec2 dPx = (uVfxKind == 6)
    ? vec2(corner.x * uVfxPosZRad.w * 1.25, mix(-280.0, uVfxPosZRad.w * 0.72, corner.y * 0.5 + 0.5))
    : (corner * uVfxPosZRad.w);

  float sx = cUv.x + (dPx.x * kCamScaleX * invD) / kArenaW - uShakeUv.x;
  float sy = cUv.y + (dPx.y * kCamLiftZ  * invD) / kArenaH - uShakeUv.y;
  gl_Position = vec4(sx * 2.0 - 1.0, (1.0 - sy) * 2.0 - 1.0, 0.0, 1.0);
  vLocalPx = dPx;
}
`;

export const VFX_QUAD_FS = `#version 300 es
precision highp float;
precision highp int;
in vec2 vLocalPx;
out vec4 outHdr;

uniform int uVfxKind;
uniform vec4 uVfxPosZRad;
uniform vec4 uVfxParam;
uniform vec2 uQBoost; // x = streakNorm (0..1), y = overdrive (0 or 1)
uniform float uTime;
uniform float uHdrEncodeScale;

uint pcgHash(uint v) {
  uint state = v * 747796405u + 2891336453u;
  uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}
float hash21(vec2 p) {
  uvec2 q = uvec2(ivec2(floor(p)) + 32768);
  return float(pcgHash(q.x ^ pcgHash(q.y))) / 4294967296.0;
}
float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
             mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
}

vec3 fireColour(float t) {
  t = clamp(t, 0.0, 1.0);
  if (t < 0.38) return mix(vec3(0.45, 0.025, 0.005), vec3(1.15, 0.34, 0.03), t / 0.38);
  if (t < 0.78) return mix(vec3(1.15, 0.34, 0.03), vec3(1.45, 0.92, 0.22), (t - 0.38) / 0.40);
  return mix(vec3(1.45, 0.92, 0.22), vec3(1.90, 1.65, 0.95), (t - 0.78) / 0.22);
}

vec3 pickupBlastGradient(int grp, float temp) {
  float t = clamp(temp, 0.0, 1.0);
  if (grp == 0) {
    vec3 c0 = vec3(0.95, 0.36, 0.04), c1 = vec3(2.25, 1.58, 0.18), c2 = vec3(3.10, 2.88, 1.95);
    return (t < 0.55) ? mix(c0, c1, t / 0.55) : mix(c1, c2, (t - 0.55) / 0.45);
  } else if (grp == 1) {
    vec3 c0 = vec3(1.45, 0.14, 0.06), c1 = vec3(2.55, 0.78, 0.14), c2 = vec3(3.15, 2.65, 1.65);
    return (t < 0.55) ? mix(c0, c1, t / 0.55) : mix(c1, c2, (t - 0.55) / 0.45);
  } else if (grp == 2) {
    vec3 c0 = vec3(0.14, 0.42, 1.55), c1 = vec3(0.42, 1.85, 2.75), c2 = vec3(2.75, 3.05, 3.25);
    return (t < 0.55) ? mix(c0, c1, t / 0.55) : mix(c1, c2, (t - 0.55) / 0.45);
  } else {
    vec3 c0 = vec3(0.92, 0.24, 1.75), c1 = vec3(0.28, 2.15, 1.22), c2 = vec3(2.55, 3.08, 2.65);
    return (t < 0.55) ? mix(c0, c1, t / 0.55) : mix(c1, c2, (t - 0.55) / 0.45);
  }
}

void pickupOrbPalette(int flags, out vec3 primary, out vec3 rimCol) {
  int grp = flags & 3;
  int pk  = (flags >> 2) & 15;
  if (grp == 0) { primary = vec3(1.88, 1.32, 0.14); rimCol = vec3(2.45, 1.92, 0.36); }
  else if (grp == 1) {
    if (pk == 3)      { primary = vec3(0.18, 1.62, 2.45); rimCol = vec3(0.55, 2.15, 2.85); }
    else if (pk == 6) { primary = vec3(2.25, 0.24, 0.28); rimCol = vec3(2.55, 0.62, 0.30); }
    else              { primary = vec3(2.15, 0.72, 0.10); rimCol = vec3(2.45, 1.28, 0.26); }
  } else if (grp == 2) {
    if (pk == 8) { primary = vec3(0.75, 1.72, 2.38); rimCol = vec3(1.65, 2.42, 2.92); }
    else         { primary = vec3(0.24, 1.52, 2.48); rimCol = vec3(0.82, 2.22, 2.95); }
  } else {
    if (pk == 9) { primary = vec3(1.48, 0.46, 2.42); rimCol = vec3(0.36, 2.35, 1.38); }
    else         { primary = vec3(0.20, 1.95, 0.92); rimCol = vec3(0.68, 2.48, 1.48); }
  }
}

void main() {
  vec3 addCol = vec3(0.0);
  float addBloom = 0.0;

  if (uVfxKind == 0) {
    // Q Skillshot Comet: 0 = Classic Fireball, 1 = Mode B Aqua Water Bolt, 2 = Electric Cyan Bounce Q
    vec2 f = normalize(vec2(uVfxParam.x, uVfxParam.y * 0.72) + vec2(1e-5, 0.0));
    vec2 r = vec2(-f.y, f.x);
    vec2 lp = vec2(dot(vLocalPx, f), dot(vLocalPx, r));
    float pRad = uVfxParam.z;
    int style = int(uVfxParam.w + 0.5);
    float streakBoost = clamp(uQBoost.x, 0.0, 1.0);
    float ovBoost = clamp(uQBoost.y, 0.0, 1.0);
    float stretch = (lp.x < 0.0) ? mix(style == 0 ? 0.36 : 0.42, 0.28, streakBoost * 0.7) : 1.05;
    float tailWob = (style == 0 && lp.x < 0.0)
      ? (sin(lp.x * 0.28 - uTime * 28.0) * 1.15 + (valueNoise(vec2(lp.x * 0.18 - uTime * 12.0, lp.y * 0.22)) - 0.5) * 2.4) * clamp(-lp.x / (pRad * 2.2), 0.0, 1.0)
      : 0.0;
    float d = length(vec2(lp.x * stretch, lp.y + tailWob));
    float maxRad = pRad * (2.5 + 0.45 * ovBoost);
    if (d >= maxRad) discard;
    float outer = exp(-(d * d) / (pRad * pRad * (1.12 + 0.35 * ovBoost)));
    float mid   = smoothstep(pRad * 1.24, pRad * 0.24, d);
    float core  = smoothstep(pRad * (0.68 + 0.14 * streakBoost), 0.0, d);
    float energyGain = 1.0 + 0.22 * streakBoost + 0.26 * ovBoost;
    if (style == 1) {
      vec3 outerC = mix(vec3(0.14, 0.95, 1.85), vec3(0.45, 2.15, 3.20), ovBoost * 0.75);
      addCol = outerC * outer * 1.25 * energyGain + vec3(0.48, 1.90, 2.75) * mid * 0.92 * (1.0 + 0.15 * ovBoost) + vec3(2.45, 3.00, 3.35) * core;
    } else if (style == 2) {
      addCol = vec3(0.20, 1.35, 2.45) * outer * 1.30 * energyGain + vec3(0.65, 2.10, 2.95) * mid * 0.95 + vec3(2.55, 2.90, 3.20) * core;
    } else {
      float lick = 0.88 + 0.22 * valueNoise(vec2(lp.x * 0.24 - uTime * 18.0, lp.y * 0.30));
      vec3 outerC = mix(vec3(1.75, 0.38, 0.04), vec3(2.45, 1.28, 0.16), streakBoost * 0.45 + ovBoost * 0.50);
      vec3 midC   = mix(vec3(2.25, 1.05, 0.18), vec3(3.15, 2.15, 0.45), streakBoost * 0.35 + ovBoost * 0.45);
      addCol = outerC * outer * 1.38 * lick * energyGain + midC * mid * 0.94 + vec3(2.95, 2.55, 1.65) * core;
    }
    addBloom = clamp((outer + mid) * (1.0 + 0.18 * ovBoost), 0.0, 1.0);
  } else if (uVfxKind == 1) {
    // Dying Enemy VFX: Classic = ONE unified single-beat fiery obliteration; Mode B = X-ray contact zap -> electric pop!
    float deathT = uVfxParam.x;
    float seedF  = uVfxParam.y;
    bool electro = (uVfxParam.z > 0.5);
    float rSq = dot(vLocalPx, vLocalPx);
    if (rSq >= 38.0 * 38.0) discard;
    float rD = sqrt(rSq);
    if (electro) {
      if (deathT < 0.42) {
        float p1 = deathT / 0.42;
        float ringR = mix(3.5, 20.0, sqrt(p1));
        float ring = smoothstep(3.4, 0.0, abs(rD - ringR)) * (1.0 - p1);
        float innerRing = smoothstep(2.4, 0.0, abs(rD - ringR * 0.56)) * (1.0 - p1) * 0.72;
        float core = exp(-rSq / 68.0) * pow(1.0 - p1, 0.85);
        float crossH = exp(-abs(vLocalPx.y) * 0.72) * exp(-abs(vLocalPx.x) * 0.12);
        float crossV = exp(-abs(vLocalPx.x) * 0.72) * exp(-abs(vLocalPx.y) * 0.12);
        float hitStar = (crossH + crossV) * smoothstep(0.55, 0.0, p1) * 0.95;
        vec3 impC = mix(vec3(0.24, 1.55, 2.95), vec3(2.85, 3.20, 3.55), clamp(core + hitStar * 0.65, 0.0, 1.0));
        addCol += impC * (ring * 1.45 + innerRing + core * 1.65 + hitStar * 1.35);
        addBloom = max(addBloom, clamp(ring + core + hitStar, 0.0, 1.0));
      }
      if (deathT > 0.66) {
        float p3 = clamp((deathT - 0.66) / 0.34, 0.0, 1.0);
        float ang = atan(vLocalPx.y, vLocalPx.x);
        float wob = 0.80 + 0.22 * sin(ang * 4.0 + seedF) + 0.14 * cos(ang * 6.0 - seedF * 1.7);
        float blastR = mix(5.5, 24.0, pow(p3, 0.58)) * wob;
        float normR = rD / max(blastR, 1.0);
        if (normR < 1.15) {
          float env = sin(p3 * 3.14159265);
          float coreF = exp(-(normR * normR) * 2.5) * env;
          float shock = smoothstep(0.28, 0.0, abs(normR - 0.86)) * (1.0 - p3);
          float temp = clamp((1.0 - normR * 0.80) * (1.20 - p3 * 0.50), 0.0, 1.0);
          vec3 fCol = mix(vec3(0.20, 1.25, 2.45), vec3(2.65, 3.10, 3.45), temp) * (1.55 + 0.85 * coreF);
          addCol += fCol * (coreF * 1.45 + shock * 1.25);
          addBloom = max(addBloom, clamp((coreF + shock) * 1.0, 0.0, 1.0));
        }
      }
    } else {
      float ang = atan(vLocalPx.y, vLocalPx.x);
      float wob = 0.84 + 0.18 * sin(ang * 4.0 + seedF) + 0.12 * cos(ang * 6.0 - seedF * 1.7);
      float blastR = mix(7.0, 33.0, pow(deathT, 0.52)) * wob;
      float normR = rD / max(blastR, 1.0);
      if (normR < 1.18) {
        float fade = pow(1.0 - deathT, 0.82);
        float snapFlash = smoothstep(0.30, 0.0, deathT);
        float coreF = exp(-(normR * normR) * 2.5) * fade;
        float ringR = mix(4.0, 30.0, pow(deathT, 0.48));
        float shock = smoothstep(3.4, 0.0, abs(rD - ringR)) * pow(1.0 - deathT, 1.10);
        float crossH = exp(-abs(vLocalPx.y) * 0.72) * exp(-abs(vLocalPx.x) * 0.12);
        float crossV = exp(-abs(vLocalPx.x) * 0.72) * exp(-abs(vLocalPx.y) * 0.12);
        float hitStar = (crossH + crossV) * snapFlash * 0.85;
        float temp = clamp((1.0 - normR * 0.76) * (1.15 - deathT * 0.58) + snapFlash * 0.35, 0.0, 1.0);
        vec3 fCol = fireColour(temp) * (1.60 + 0.90 * coreF + 0.55 * snapFlash);
        addCol += fCol * (coreF * 1.35 + shock * 1.20) + vec3(3.3, 2.85, 1.85) * hitStar;
        addBloom = max(addBloom, clamp((coreF + shock + hitStar) * 1.0, 0.0, 1.0));
      }
    }
    if (addBloom <= 0.004 && dot(addCol, addCol) <= 1e-5) discard;
  } else if (uVfxKind == 2) {
    float a = uVfxParam.x;
    float isDest = uVfxParam.y;
    float rSq = dot(vLocalPx, vLocalPx);
    if (rSq >= 46.0 * 46.0) discard;
    float rF = sqrt(rSq);
    float snap = pow(a, 0.75);
    float win = smoothstep(46.0, 18.0, rF);
    float armH = exp(-abs(vLocalPx.y) * 0.62) * exp(-abs(vLocalPx.x) * 0.082);
    float armV = exp(-abs(vLocalPx.x) * 0.62) * exp(-abs(vLocalPx.y) * 0.068);
    vec2 dRot = vec2(vLocalPx.x + vLocalPx.y, vLocalPx.x - vLocalPx.y) * 0.7071;
    float armD = (exp(-abs(dRot.y) * 0.78) * exp(-abs(dRot.x) * 0.15)
                + exp(-abs(dRot.x) * 0.78) * exp(-abs(dRot.y) * 0.15)) * 0.55;
    float core = exp(-rSq / mix(52.0, 80.0, isDest));
    float ring = smoothstep(2.4, 0.0, abs(rF - mix(34.0, 6.0, a))) * 0.85;
    float flare = ((armH + armV + armD + core * 1.45) * win + ring) * snap * mix(0.90, 1.15, isDest);
    vec3 flashCol = mix(vec3(2.45, 1.92, 0.28), vec3(3.10, 3.00, 2.35), clamp(core + (armH + armV) * 0.45, 0.0, 1.0));
    addCol = flashCol * flare * 0.85;
    addBloom = clamp(flare * 0.75, 0.0, 1.0);
  } else if (uVfxKind == 3) {
    // Protective Invulnerability OR Glacial Arcane Shield Dome
    float rSq = dot(vLocalPx, vLocalPx);
    if (rSq >= 28.0 * 28.0) discard;
    float rP = sqrt(rSq);
    bool isArcaneShield = (uVfxParam.y > 0.5);
    float blink = (!isArcaneShield && uVfxParam.x < 0.85) ? (0.45 + 0.55 * step(0.0, sin(uTime * 32.0))) : 1.0;
    float rim = smoothstep(2.6, 0.0, abs(rP - (isArcaneShield ? 21.5 : 23.0)));
    float dome = smoothstep(23.5, 5.0, rP) * (isArcaneShield ? 0.18 : 0.14);
    vec3 shCol = isArcaneShield
      ? mix(vec3(0.32, 1.55, 2.45), vec3(1.95, 2.55, 2.95), 0.5 + 0.5 * sin(uTime * 7.0 + atan(vLocalPx.y, vLocalPx.x) * 4.0))
      : mix(vec3(0.28, 1.45, 2.20), vec3(2.1, 1.75, 0.36), 0.5 + 0.5 * sin(uTime * 9.0 + atan(vLocalPx.y, vLocalPx.x) * 3.0));
    addCol = shCol * (rim * 1.15 + dome) * blink;
    addBloom = rim * blink;
  } else if (uVfxKind == 4) {
    // Enemy-Death-Style Kinetic Detonation for Grabbed Floating Orbs (ZERO confetti!)
    float p = uVfxParam.x;
    float sc = uVfxParam.y;
    float seedF = uVfxParam.z;
    int grp = int(uVfxParam.w + 0.5);
    float rSq = dot(vLocalPx, vLocalPx);
    float maxB = 42.0 * sc;
    if (rSq > maxB * maxB) discard;
    float rD = sqrt(rSq);
    if (p < 0.38) {
      float p1 = p / 0.38;
      float ringR = mix(4.0, 26.0 * sc, sqrt(p1));
      float ring = smoothstep(3.4 * sc, 0.0, abs(rD - ringR)) * (1.0 - p1);
      float core = exp(-rSq / (64.0 * sc * sc)) * (1.0 - p1);
      vec3 impC = mix(pickupBlastGradient(grp, 0.65), pickupBlastGradient(grp, 1.0), core);
      addCol += impC * (ring * 1.18 + core * 1.32);
      addBloom = max(addBloom, clamp(ring + core, 0.0, 1.0));
    }
    if (p > 0.20) {
      float p2 = clamp((p - 0.20) / 0.80, 0.0, 1.0);
      float ang = atan(vLocalPx.y, vLocalPx.x);
      float wob = 0.80 + 0.22 * sin(ang * 4.0 + seedF) + 0.14 * cos(ang * 6.0 - seedF * 1.7);
      float blastR = mix(6.0, 34.0 * sc, pow(p2, 0.58)) * wob;
      float normR = rD / max(blastR, 1.0);
      if (normR < 1.15) {
        float env = sin(p2 * 3.14159265);
        float coreF = exp(-(normR * normR) * 2.8) * env;
        float shock = smoothstep(0.28, 0.0, abs(normR - 0.84)) * (1.0 - p2);
        float temp = clamp((1.0 - normR * 0.82) * (1.15 - p2 * 0.52), 0.0, 1.0);
        vec3 bCol = pickupBlastGradient(grp, temp) * (1.28 + 0.65 * coreF);
        addCol += bCol * (coreF * 1.10 + shock * 0.92);
        addBloom = max(addBloom, clamp((coreF + shock) * 0.95, 0.0, 1.0));
      }
    }
    if (addBloom <= 0.004 && dot(addCol, addCol) <= 1e-5) discard;
  } else if (uVfxKind == 5) {
    // Volumetric Floating Orb Atmospheric Halo & Tilted Orbital Ring!
    float rad = uVfxParam.x;
    float seed = uVfxParam.y;
    int flags = int(uVfxParam.z + 0.5);
    float remain = uVfxParam.w;
    if (remain < 3.0 && sin(uTime * 22.0) < -0.25) discard;
    int pk = (flags >> 2) & 15;
    bool isCoin = (pk == 1);
    float rSq = dot(vLocalPx, vLocalPx);
    float maxH = rad * 2.6 + 8.0;
    if (rSq > maxH * maxH) discard;
    vec3 pCol, rCol;
    pickupOrbPalette(flags, pCol, rCol);
    float r = sqrt(rSq);
    float pulse = 0.86 + 0.18 * sin(uTime * 5.2 + seed * 2.0);
    float aura = exp(-(r * r) / (rad * rad * 2.15)) * smoothstep(maxH, rad * 0.65, r) * (isCoin ? 0.34 : 0.44) * pulse;
    float ringAdd = 0.0;
    if (!isCoin) {
      float tilt = 0.34 * sin(uTime * 1.4 + seed);
      float ct = cos(tilt), st = sin(tilt);
      vec2 tr = vec2(vLocalPx.x * ct - vLocalPx.y * st, (vLocalPx.x * st + vLocalPx.y * ct) * 2.45);
      float ringD = abs(length(tr) - rad * 1.48);
      if (vLocalPx.y > 0.0 || r > rad * 0.96) {
        float dash = 0.72 + 0.28 * sin(atan(tr.y, tr.x) * 2.0 + uTime * 4.5 + seed);
        ringAdd = smoothstep(2.2, 0.0, ringD) * 0.65 * dash;
      }
    }
    addCol = pCol * aura + rCol * ringAdd;
    addBloom = clamp(aura * 0.85 + ringAdd * 0.90, 0.0, 1.0);
  } else if (uVfxKind == 6) {
    // Mode B Torrential Rainstorm Curtain (3 parallax slanted streak layers + sky flash!)
    float phase = uVfxParam.x;
    float seed  = uVfxParam.y;
    float rad   = uVfxPosZRad.w;
    float rx = vLocalPx.x;
    float rzH = -vLocalPx.y;
    float env = smoothstep(0.0, 0.08, phase) * smoothstep(1.0, 0.72, phase);
    float stormW = rad * 1.22;
    float horizMask = smoothstep(stormW * 1.05, stormW * 0.22, abs(rx + sin(rzH * 0.018 + uTime * 2.2) * 16.0));
    float vertMask  = smoothstep(-rad * 0.65, -rad * 0.12, rzH) * smoothstep(285.0, 195.0, rzH);
    float mask = horizMask * vertMask * env;
    if (mask <= 0.01) discard;

    vec2 sp1 = vec2(rx + rzH * 0.20, rzH + uTime * 560.0);
    float c1F = fract(sp1.x / 9.5);
    float c1Rnd = hash21(vec2(floor(sp1.x / 9.5), seed));
    float y1 = fract((sp1.y + c1Rnd * 120.0) / 52.0);
    float s1 = smoothstep(0.12, 0.02, abs(c1F - 0.5)) * smoothstep(0.0, 0.28, y1) * smoothstep(0.92, 0.45, y1) * step(0.28, c1Rnd);

    vec2 sp2 = vec2(rx + rzH * 0.22 + 13.7, rzH + uTime * 450.0);
    float c2F = fract(sp2.x / 6.2);
    float c2Rnd = hash21(vec2(floor(sp2.x / 6.2), seed + 37.0));
    float y2 = fract((sp2.y + c2Rnd * 95.0) / 38.0);
    float s2 = smoothstep(0.14, 0.025, abs(c2F - 0.5)) * smoothstep(0.0, 0.30, y2) * smoothstep(0.95, 0.50, y2) * step(0.22, c2Rnd);

    float skyFlash = exp(-pow((phase - 0.06) / 0.045, 2.0)) * 0.90 + exp(-pow((phase - 0.48) / 0.035, 2.0)) * 0.45;
    float rainStrength = clamp((s1 * 0.65 + s2 * 0.42) * mask, 0.0, 0.85);
    if (rainStrength <= 0.01) discard;
    addCol = mix(vec3(0.46, 0.78, 1.05), vec3(1.15, 1.48, 1.85), clamp(s1 + skyFlash * 0.45, 0.0, 1.0)) * rainStrength * 0.72;
    addBloom = rainStrength * (0.18 + 0.25 * skyFlash);
  } else if (uVfxKind == 8) {
    // Boss Nidalee-Q Style Long Thin Skillshot (style 0 = Solar Javelin, style 3 = Electric Needle)
    vec2 f = normalize(vec2(uVfxParam.x, uVfxParam.y * 0.72) + vec2(1e-5, 0.0));
    vec2 r = vec2(-f.y, f.x);
    vec2 lp = vec2(dot(vLocalPx, f), dot(vLocalPx, r));
    int style = int(uVfxParam.w + 0.5);
    if (style == 0) {
      if (lp.x <= -38.0 || lp.x >= 18.0 || abs(lp.y) >= 11.0) discard;
      float halfW = (lp.x > 0.0)
        ? max(0.0, (14.5 - lp.x) * 0.34)
        : mix(3.4, 0.6, clamp(-lp.x / 34.0, 0.0, 1.0));
      float dEdge = abs(lp.y) - halfW;
      float lenMask = smoothstep(-35.0, -24.0, lp.x) * smoothstep(15.5, 13.0, lp.x);
      float body   = smoothstep(0.9, -0.8, dEdge) * lenMask;
      float hotTip = smoothstep(0.4, -1.2, abs(lp.y) - halfW * 0.55) * smoothstep(-8.0, 10.0, lp.x) * lenMask;
      float aura   = exp(-(lp.y * lp.y) / 14.0) * smoothstep(-34.0, 6.0, lp.x) * smoothstep(17.0, 10.0, lp.x) * 0.55;
      addCol = vec3(2.45, 0.42, 0.08) * (body * 1.35 + aura) + vec3(3.25, 2.85, 1.45) * hotTip;
      addBloom = clamp(body * 0.85 + hotTip + aura * 0.5, 0.0, 1.0);
      if (addBloom <= 0.005) discard;
    } else {
      if (lp.x <= -40.0 || lp.x >= 18.0 || abs(lp.y) >= 11.0) discard;
      float tick = floor(uTime * 36.0);
      float zig  = (valueNoise(vec2(lp.x * 0.18 + tick * 2.7, 3.1)) - 0.5) * 2.6 * smoothstep(6.0, -24.0, lp.x);
      float ly   = abs(lp.y - zig);
      float halfW = (lp.x > 0.0)
        ? max(0.0, (15.0 - lp.x) * 0.30)
        : mix(3.0, 0.5, clamp(-lp.x / 36.0, 0.0, 1.0));
      float dEdge = ly - halfW;
      float lenMask = smoothstep(-38.0, -24.0, lp.x) * smoothstep(16.0, 13.0, lp.x);
      float body = smoothstep(0.9, -0.7, dEdge) * lenMask;
      float core = smoothstep(0.4, -1.0, ly - halfW * 0.52) * lenMask;
      float aura = exp(-(ly * ly) / 14.0) * smoothstep(-36.0, 8.0, lp.x) * smoothstep(17.0, 10.0, lp.x) * 0.65;
      addCol = vec3(0.24, 1.65, 3.35) * (body * 1.45 + aura)
             + vec3(2.45, 2.15, 0.45) * smoothstep(8.0, 14.0, lp.x) * body
             + vec3(3.15, 3.45, 3.75) * core;
      addBloom = clamp(body * 0.85 + core + aura * 0.5, 0.0, 1.0);
      if (addBloom <= 0.005) discard;
    }
  } else if (uVfxKind == 9) {
    // Crisp Directional 45ms Q Muzzle Flash Starburst at Casting Hand!
    float rSqM = dot(vLocalPx, vLocalPx);
    if (rSqM >= 26.0 * 26.0) discard;
    vec2 mf = normalize(vec2(uVfxParam.x, uVfxParam.y * 0.72) + vec2(1e-5, 0.0));
    vec2 mr = vec2(-mf.y, mf.x);
    vec2 ml = vec2(dot(vLocalPx, mf), dot(vLocalPx, mr));
    float a = uVfxParam.z * uVfxParam.z;
    bool electro = (uVfxParam.w > 0.5);
    float fwdCone = smoothstep(-3.0, 2.0, ml.x) * exp(-max(0.0, ml.x) * 0.11) * exp(-abs(ml.y) * (0.34 + max(0.0, ml.x) * 0.018));
    float crossSpike = exp(-abs(ml.x) * 0.52) * exp(-abs(ml.y) * 0.16);
    float coreFlash = exp(-rSqM / 18.0);
    float flare = (fwdCone * 1.05 + crossSpike * 0.85 + coreFlash * 0.85) * a;
    if (flare <= 0.005) discard;
    vec3 mCol = electro
      ? mix(vec3(0.32, 1.85, 3.20), vec3(2.80, 3.30, 3.70), clamp(coreFlash + uQBoost.y * 0.35, 0.0, 1.0))
      : mix(vec3(2.55, 1.15, 0.18), vec3(3.40, 3.05, 1.95), clamp(coreFlash + uQBoost.y * 0.35, 0.0, 1.0));
    addCol = mCol * flare * (1.0 + 0.30 * uQBoost.x);
    addBloom = clamp(flare * 0.85, 0.0, 1.0);
  } else {
    // Mode B Razor-Sharp High-Voltage Chain Lightning Arc (uVfxKind == 7)
    float tc = clamp(vLocalPx.x, 0.0, 1.0);
    float perpCoord = vLocalPx.y;
    float lifeFade = clamp(1.0 - uVfxParam.z, 0.0, 1.0);
    float seedF = uVfxParam.w;
    float tick = floor(uTime * 32.0 + seedF);
    float envEnd = sin(tc * 3.14159265);
    float jitter = ((valueNoise(vec2(tc * 10.0 + tick * 2.7, seedF * 1.9)) - 0.5) * 0.68
                  + (valueNoise(vec2(tc * 26.0 - tick * 4.3, seedF * 3.1)) - 0.5) * 0.24) * envEnd;
    float d = abs(perpCoord - jitter);
    float strobe = 0.75 + 0.25 * sin(uTime * 110.0 + seedF);
    float core = smoothstep(0.11, 0.025, d) * lifeFade;
    float halo = exp(-(d * d) / (0.18 * 0.18)) * lifeFade;
    if (halo <= 0.02) discard;
    addCol = mix(vec3(0.22, 1.85, 3.65), vec3(3.35, 3.80, 4.25), core) * (core * 2.15 + halo * 0.65) * strobe;
    addBloom = clamp(core * 0.90 + halo * 0.38, 0.0, 1.0);
  }

  outHdr = vec4(max(addCol, vec3(0.0)) * uHdrEncodeScale, clamp(addBloom, 0.0, 1.0));
}
`;
// ============================================================================
// 8. 2.5D Voxel Particle Pass (WebGL2 gl.POINTS drawn directly into uHdr!)
// ============================================================================
export const PARTICLE_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPosZ;   // x, y, z in arena coords
layout(location = 1) in vec4 aColor;  // r, g, b (HDR), a (alpha)
layout(location = 2) in float aSize;

uniform vec2 uSimDim;
uniform vec2 uShakeUv;
uniform float uHdrEncodeScale;

out vec4 vColor;

const float kArenaW   = 960.0;
const float kArenaH   = 540.0;
const float kCamD0    = 1.24;
const float kCamD1    = 0.78;
const float kCamTopY  = 0.11;
const float kCamBotY  = 0.94;
const float kCamScaleX = 1.00;
const float kCamLiftZ  = 0.92;

void main() {
  float u = aPosZ.x / kArenaW;
  float v = aPosZ.y / kArenaH;
  float d = mix(kCamD0, kCamD1, clamp(v, -0.35, 1.35));
  float invD = 1.0 / max(d, 0.25);
  float sx = 0.5 + (u - 0.5) * (kCamScaleX * invD) - uShakeUv.x;
  float tNorm = (v * kCamD1) * invD;
  float sy = mix(kCamTopY, kCamBotY, tNorm) - (aPosZ.z / kArenaH) * (kCamLiftZ * invD) - uShakeUv.y;

  gl_Position = vec4(sx * 2.0 - 1.0, (1.0 - sy) * 2.0 - 1.0, 0.0, 1.0);
  gl_PointSize = max(1.5, aSize * (uSimDim.y / 540.0) * invD);
  vColor = vec4(aColor.rgb * uHdrEncodeScale, aColor.a);
}
`;

export const PARTICLE_FS = `#version 300 es
precision highp float;
in vec4 vColor;
out vec4 outColor;
void main() {
  vec2 p = abs(gl_PointCoord - 0.5) * 2.0;
  float mask = smoothstep(0.96, 0.52, max(p.x, p.y));
  if (mask <= 0.01) discard;
  outColor = vec4(vColor.rgb * mask, clamp(vColor.a * mask, 0.0, 1.0));
}
`;

// ============================================================================
// 9. Half-Res Emissive-Masked Bloom Horizontal Pass
// ============================================================================
export const BLOOM_H_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outBloom;
uniform sampler2D uHdrTex;
uniform vec2 uBloomInvDim;
uniform float uHdrDecodeScale;

const float kWeights[5] = float[5](0.227027, 0.1945946, 0.1216216, 0.054054, 0.016216);

vec3 extractBright(vec2 uv) {
  vec4 s = texture(uHdrTex, uv);
  vec3 rgb = s.rgb * uHdrDecodeScale;
  float lum = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
  float thrLo = mix(1.30, 0.72, s.a);
  float thrHi = mix(1.95, 1.35, s.a);
  float knee = smoothstep(thrLo, thrHi, lum);
  return rgb * knee * mix(0.25, 1.0, s.a);
}

void main() {
  float stepX = uBloomInvDim.x * 1.45;
  vec3 sum = extractBright(vUv) * kWeights[0];
  for (int i = 1; i < 5; ++i) {
    vec2 off = vec2(stepX * float(i), 0.0);
    sum += extractBright(clamp(vUv + off, vec2(0.001), vec2(0.999))) * kWeights[i];
    sum += extractBright(clamp(vUv - off, vec2(0.001), vec2(0.999))) * kWeights[i];
  }
  outBloom = vec4(sum / max(uHdrDecodeScale, 1.0), 1.0);
}
`;

// ============================================================================
// 10. Bloom Vertical + Dynamic Burst Compression + Hue-Preserving ACES -> Screen
// ============================================================================
export const TONEMAP_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uHdrTex;
uniform sampler2D uBloomTex;
uniform vec2 uBloomInvDim;
uniform float uHdrDecodeScale;
uniform float uBloomIntensity;
uniform float uBurstLoad;

const float kWeights[5] = float[5](0.227027, 0.1945946, 0.1216216, 0.054054, 0.016216);

vec3 acesToneMap(vec3 x) {
  const float a = 2.51;
  const float b = 0.03;
  const float c = 2.43;
  const float d = 0.59;
  const float e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

void main() {
  float stepY = uBloomInvDim.y * 1.45;
  vec3 bloom = texture(uBloomTex, vUv).rgb * kWeights[0];
  for (int i = 1; i < 5; ++i) {
    vec2 off = vec2(0.0, stepY * float(i));
    bloom += texture(uBloomTex, clamp(vUv + off, vec2(0.001), vec2(0.999))).rgb * kWeights[i];
    bloom += texture(uBloomTex, clamp(vUv - off, vec2(0.001), vec2(0.999))).rgb * kWeights[i];
  }
  bloom *= max(uHdrDecodeScale, 1.0);

  float effBloom = uBloomIntensity * mix(1.0, 0.50, clamp(uBurstLoad, 0.0, 1.0));
  vec3 hdr = texture(uHdrTex, vUv).rgb * uHdrDecodeScale + bloom * effBloom;

  vec2 vc = (vUv - 0.5) * vec2(1.10, 1.0);
  float vig = clamp(1.0 - dot(vc, vc) * 0.26, 0.78, 1.0);
  hdr *= vig;

  vec3 x = hdr * 1.12;
  float pk = max(max(x.r, x.g), max(x.b, 1e-4));
  vec3 mapped = mix(acesToneMap(x), (x / pk) * acesToneMap(vec3(pk)).r, 0.46);
  vec3 srgb = pow(clamp(mapped, vec3(0.0), vec3(1.0)), vec3(1.0 / 2.2));
  outColor = vec4(srgb, 1.0);
}
`;
