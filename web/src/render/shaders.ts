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
const int EV_LOL_FLASH        = 17;
const int EV_WATER_EVAPORATE  = 18;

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

float evalWaterfallOutcropH(vec2 vp, out float isFallsFace) {
  isFallsFace = 0.0;
  vec2 d = vp - kWaterfallOrigin;
  if (d.x < -82.0 || d.x > 74.0 || d.y < -62.0 || d.y > 42.0) return 0.0;

  vec2 ell = vec2(d.x / 66.0, (d.y + 12.0) / 42.0);
  float n = valueNoise(vp * 0.065 + vec2(5.4, 1.8));
  float mask = 1.0 - (length(ell) + (n - 0.5) * 0.34);
  if (mask <= 0.0) return 0.0;

  float chuteX = abs(vp.x - kWaterfallDrop.x) / 18.0;
  bool inChute = (chuteX < 1.0 && vp.y > kWaterfallOrigin.y - 24.0 && vp.y < kWaterfallDrop.y + 20.0);
  float rawH = 10.0 + mask * 26.0 + n * 6.0;
  if (inChute) {
    float dropT = clamp((vp.y - (kWaterfallOrigin.y - 8.0)) / 36.0, 0.0, 1.0);
    rawH = mix(24.0, 4.0, dropT * dropT) + (1.0 - chuteX) * 2.0;
    isFallsFace = 1.0;
  }
  return floor(max(3.0, rawH) / 2.5) * 2.5;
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
${COMMON_GLSL}

void main() {
  vec2 arenaPos = vUv * vec2(kArenaW, kArenaH);
  vec2 qPos = floor(arenaPos / 1.8) * 1.8;
  float grain = hashFloat(uvec3(uvec2(ivec2(qPos) + 500), 91u));
  float nBig  = fbm(qPos * 0.011 + vec2(3.2, 7.4));
  float nMid  = fbm(qPos * 0.036 + vec2(12.1, 4.9));
  float nFine = valueNoise(qPos * 0.16);
  float tuft  = valueNoise(floor(arenaPos / 3.0) * 0.32 + vec2(5.1, 9.7));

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
        float dPlunge = length(arenaPos - vec2(238.0, 74.0));
        float dStep   = length(arenaPos - vec2(648.0, 355.0));
        if (dPlunge < 28.0) {
          heat = int(clamp((1.0 - dPlunge / 28.0) * 165.0, 0.0, 180.0));
        } else if (dStep < 16.0) {
          heat = int(clamp((1.0 - dStep / 16.0) * 125.0, 0.0, 150.0));
        }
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
      heat  = 175;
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
    if (minTreeD < 92.0 && nMid > 0.44) {
      matId = (nFine > 0.42) ? MAT_BUSH : MAT_MOSS;
      shade = int(clamp((0.22 + 0.50 * nFine + 0.18 * grain) * 255.0, 0.0, 255.0));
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
//    layout(location=0) outAlbedo (gamma-encoded RGB + alpha)
//    layout(location=1) outNormal (normal.xy + emissive + matTag)
// ============================================================================
export const SPRITE_BAKE_FS = `#version 300 es
precision highp float;
precision highp int;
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

PixOut dispatchCell(ivec2 cell, vec2 p) {
  int cx = cell.x;
  int cy = cell.y;
  if (cy == 0) {
    if (cx < 8) return evalHero(p, 1, 0, cx);
    return evalHero(p, 2, 0, cx - 8);
  }
  if (cy == 1) {
    if (cx < 8)  return evalHero(p, 3, 0, cx);
    if (cx < 12) return evalHero(p, 1, 1, cx - 8);
    return evalHero(p, 3, 1, cx - 12);
  }
  if (cy == 2) {
    if (cx < 3)  return evalHero(p, 1, 2, cx);
    if (cx < 6)  return evalHero(p, 3, 2, cx - 3);
    if (cx < 9)  return evalHero(p, 1, 3, cx - 6);
    if (cx < 13) return evalHero(p, 1, 4, cx - 9);
    return evalHero(p, 1, 5, cx - 13);
  }
  if (cy == 3) return evalLancer(p, 0, cx >= 8, cx & 7);
  if (cy == 4) return evalLancer(p, 1, cx >= 8, cx & 7);
  if (cy == 5) return evalLancer(p, 2, cx >= 8, cx & 7);
  if (cy == 6) {
    if (cx < 8)  return evalHeartCell(p, cx);
    if (cx == 8) return evalBrazierCell(p);
    return emptyPix();
  }
  if (cy == 7) {
    if (cx < 8) return evalHero(p, 0, 0, cx);
    return evalHero(p, 4, 0, cx - 8);
  }
  return emptyPix();
}

void main() {
  ivec2 coord = ivec2(gl_FragCoord.xy);
  ivec2 cell = coord / 64;
  ivec2 local = coord - cell * 64;
  vec2 p = vec2(float(local.x) - 32.0, float(local.y) - 8.0);

  // Fast bounding-box reject skips ~65% of atlas texels before any SDF math!
  if (abs(p.x) > 25.0 || p.y < -3.0 || p.y > 49.0) {
    outAlbedo = vec4(0.0);
    outNormal = vec4(0.5, 0.5, 0.0, 0.0);
    return;
  }

  PixOut cur = dispatchCell(cell, p);
  vec3 encCol = sqrt(clamp(cur.col, vec3(0.0), vec3(1.0)));
  outAlbedo = vec4(encCol, cur.a);
  outNormal = vec4(cur.nxy * 0.5 + 0.5, clamp(cur.em, 0.0, 1.0), clamp(cur.tag, 0.0, 1.0));
}
`;

// Pass 2 of Sprite Bake: ultra-fast 4-texel neighbor lookup for crisp 1-px dark pixel-art outline!
export const SPRITE_OUTLINE_FS = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D uRawAlbedo;
out vec4 outAlbedo;

void main() {
  ivec2 coord = ivec2(gl_FragCoord.xy);
  vec4 cur = texelFetch(uRawAlbedo, coord, 0);
  if (cur.a >= 0.5) {
    outAlbedo = cur;
    return;
  }
  ivec2 cell = coord / 64;
  ivec2 lo = cell * 64;
  ivec2 hi = lo + ivec2(63);
  bool nearSolid =
    (texelFetch(uRawAlbedo, clamp(coord + ivec2( 1,  0), lo, hi), 0).a > 0.5) ||
    (texelFetch(uRawAlbedo, clamp(coord + ivec2(-1,  0), lo, hi), 0).a > 0.5) ||
    (texelFetch(uRawAlbedo, clamp(coord + ivec2( 0,  1), lo, hi), 0).a > 0.5) ||
    (texelFetch(uRawAlbedo, clamp(coord + ivec2( 0, -1), lo, hi), 0).a > 0.5);
  if (nearSolid) {
    vec3 outCol = (cell.y >= 3 && cell.y <= 5) ? vec3(0.018, 0.004, 0.008)
                : ((cell.y == 6 && cell.x < 8) ? vec3(0.006, 0.003, 0.010) : vec3(0.008, 0.014, 0.026));
    outAlbedo = vec4(sqrt(outCol), 0.96);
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
uniform int uEmitterCount;
uniform vec4 uEmitPos[32];  // xy = prevPos, zw = pos
uniform vec4 uEmitMeta[32]; // xy = dir, z = radius, w = strength
uniform int uEmitKind[32];

${COMMON_GLSL}

const vec2 kFluidSize = vec2(240.0, 135.0);

vec2 decodeVel(vec2 rg) { return (rg - 0.5) * 84.0; }
vec2 encodeVel(vec2 v)  { return clamp(v / 84.0 + 0.5, 0.0, 1.0); }

void main() {
  vec2 arenaPos = vUv * vec2(kArenaW, kArenaH);
  float fluidScale = kFluidSize.x / kArenaW;

  // Semi-Lagrangian self-advection + gentle curl swirl
  vec2 v0 = decodeVel(texture(uVelTex, vUv).rg);
  vec2 backUv = clamp(vUv - (v0 * uDt) / kFluidSize, vec2(0.002), vec2(0.998));
  vec2 vel = decodeVel(texture(uVelTex, backUv).rg);

  // Local curl confinement from 4 neighbors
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

  // Waterfall plunge splash current
  vec2 dFall = arenaPos - vec2(238.0, 76.0);
  float dFallSq = dot(dFall, dFall);
  if (dFallSq < 42.0 * 42.0) {
    float g = exp(-dFallSq / (2.0 * 18.0 * 18.0));
    vel += vec2(1.4 + sin(uTime * 4.5 + arenaPos.x * 0.14) * 0.8, 2.2) * g * fluidScale;
  }

  // 6 perimeter brazier updrafts
  for (int bi = 0; bi < 6; ++bi) {
    vec2 dB = arenaPos - kBrazierPos[bi];
    float dSq = dot(dB, dB);
    if (dSq < 22.0 * 22.0) {
      float g = exp(-dSq / (2.0 * 9.0 * 9.0));
      vel += vec2(sin(uTime * 3.2 + float(bi)) * 0.5, -1.25) * g * fluidScale;
    }
  }

  // Live thermal / steam updrafts from pixel-sand
  vec4 sc = texture(uSandTex, vUv);
  int smat = cellMat(sc);
  int sheat = cellHeat(sc);
  int sflg = cellFlags(sc);
  if (smat == MAT_FIRE || smat == MAT_EMBER) {
    float h = float(sheat) / 255.0;
    float sw = (hashFloat(uvec3(uvec2(gl_FragCoord.xy), uFrame)) - 0.5) * 2.0;
    vel += vec2(sw * 0.48, -0.75) * h;
  } else if (smat == MAT_SHORE && sflg == 1 && sheat > 22) {
    float h = float(sheat) / 255.0;
    float sw = (hashFloat(uvec3(uvec2(gl_FragCoord.xy), uFrame + 13u)) - 0.5) * 2.2;
    vel += vec2(sw * 1.15, -2.35) * h;
  } else if (smat == MAT_WATER && sheat > 64) {
    float h = float(sheat) / 255.0;
    float sw = (hashFloat(uvec3(uvec2(gl_FragCoord.xy), uFrame + 7u)) - 0.5) * 1.8;
    vel += vec2(sw * 0.65, -1.25) * h;
  }

  // Combat emitters
  for (int i = 0; i < 32; ++i) {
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

    if (kind == EV_FIREBALL_TRAIL) {
      vec2 perp = vec2(-eDir.y, eDir.x);
      float gTight = exp(-(d * d) / (2.0 * (r * 0.42) * (r * 0.42)));
      vel += (eDir * 14.0 + perp * sign(dot(fromC, perp)) * 4.5) * gTight * str * fluidScale;
    } else if (kind == EV_FIREBALL_EXPLODE || kind == EV_PLAYER_HIT) {
      float turb = 0.50 + 0.85 * fbm(arenaPos * 0.075 + vec2(curP.x * 0.07, -curP.y * 0.07));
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
    } else if (kind == EV_HEART_PICKUP) {
      float ring = exp(-pow((distC - r * 0.58) / (r * 0.34), 2.0));
      vec2 tang = vec2(-radial.y, radial.x);
      vel += (radial * 34.0 * (g + ring) + tang * 22.0 * ring) * str * fluidScale;
    } else if (kind == EV_NPC_DEATH) {
      vel += (radial * 29.0 + eDir * 12.0) * g * str * fluidScale;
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
//    RGBA = dye / 4.0 (range [0, 4.0])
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
uniform int uEmitterCount;
uniform vec4 uEmitPos[32];
uniform vec4 uEmitMeta[32];
uniform int uEmitKind[32];

${COMMON_GLSL}

const vec2 kFluidSize = vec2(240.0, 135.0);

vec2 decodeVel(vec2 rg) { return (rg - 0.5) * 84.0; }

void main() {
  vec2 arenaPos = vUv * vec2(kArenaW, kArenaH);
  vec2 vel = decodeVel(texture(uVelTex, vUv).rg);
  vec2 backUv = clamp(vUv - (vel * uDt) / kFluidSize, vec2(0.002), vec2(0.998));
  vec4 dye = texture(uDyeTex, backUv) * 4.0;
  dye *= pow(0.22, uDt);

  // Waterfall plunge mist
  vec2 dFall = arenaPos - vec2(238.0, 76.0);
  float dFallSq = dot(dFall, dFall);
  if (dFallSq < 42.0 * 42.0) {
    float g = exp(-dFallSq / (2.0 * 18.0 * 18.0));
    dye.rgb += vec3(0.10, 0.24, 0.30) * g * 0.14;
    dye.a   += 0.12 * g;
  }

  // 6 perimeter brazier ember plumes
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

  // Live fire, ember, evaporated steaming riverbed, & boiling/electrified water plumes
  vec4 sc = texture(uSandTex, vUv);
  int smat = cellMat(sc);
  int sheat = cellHeat(sc);
  int saux = cellAux6(sc);
  int sflg = cellFlags(sc);
  if (smat == MAT_FIRE) {
    float h = float(sheat) / 255.0;
    dye.rgb += vec3(0.42, 0.14, 0.025) * h * 0.34;
    dye.a   += 0.26 * h;
  } else if (smat == MAT_EMBER) {
    float h = float(sheat) / 255.0;
    dye.rgb += ((saux == 62) ? vec3(0.08, 0.24, 0.38) : vec3(0.09, 0.08, 0.10)) * h * 0.22;
    dye.a   += 0.12 * h;
  } else if (smat == MAT_SHORE && sflg == 1 && sheat > 22) {
    float h = float(sheat) / 255.0;
    dye.rgb += vec3(0.54, 0.62, 0.68) * h * 0.42;
    dye.a   += 0.46 * h;
  } else if (smat == MAT_WATER && sheat > 64) {
    float h = float(sheat) / 255.0;
    dye.rgb += ((sflg == 2) ? vec3(0.10, 0.38, 0.58) : vec3(0.26, 0.34, 0.40)) * h * 0.25;
    dye.a   += 0.24 * h;
  }

  for (int i = 0; i < 32; ++i) {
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
    } else if (kind == EV_FIREBALL_EXPLODE || kind == EV_PLAYER_HIT) {
      float turb = 0.50 + 0.85 * fbm(arenaPos * 0.075 + vec2(curP.x * 0.07, -curP.y * 0.07));
      float ring = exp(-pow((distC - r * 0.46) / (r * 0.32), 2.0)) * turb;
      dye.rgb += mix(vec3(2.3, 0.52, 0.07), vec3(2.2, 0.96, 0.18), turb * 0.45) * (g * 0.72 + ring * 0.42) * str;
      dye.a   += 1.25 * (g + ring * 0.50) * turb * str;
    } else if (kind == EV_CHAOS_EXPLOSION) {
      float ring = exp(-pow((distC - r * 0.62) / (r * 0.26), 2.0));
      float core = exp(-(distC * distC) / (2.0 * (r * 0.30) * (r * 0.30)));
      float turb = 0.38 + 0.92 * fbm(arenaPos * 0.036 + vec2(uTime * 0.7, -uTime * 0.5));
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
    } else if (kind == EV_NPC_DEATH) {
      float turb = 0.48 + 0.88 * fbm(arenaPos * 0.07 + vec2(curP.y * 0.08, curP.x * 0.05));
      float ring = exp(-pow((distC - r * 0.52) / (r * 0.34), 2.0)) * turb;
      dye.rgb += mix(vec3(1.95, 0.34, 0.05), vec3(0.42, 0.16, 0.10), smoothstep(0.25, 0.90, distC / max(r, 1.0))) * (g + ring * 0.55) * str;
      dye.a   += 1.75 * (g + ring * 0.65) * turb * str;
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
    } else if (kind == EV_FOOTSTEP) {
      dye.rgb += vec3(0.14, 0.13, 0.10) * g * str;
      dye.a   += 0.26 * g * str;
    }
  }

  float maxC = max(dye.r, max(dye.g, dye.b));
  if (maxC > 4.0) dye.rgb *= (4.0 / maxC);
  dye.a = min(dye.a, 4.0);
  outDye = clamp(dye * 0.25, 0.0, 1.0);
}
`;

// ============================================================================
// 6. Live Pixel-Sand Cellular Automaton (640x360 RGBA8 ping-pong)
//    - Priority EV_WATER_EVAPORATE pass -> flash-dried steaming riverbed
//    - Strictly downstream waterfall refill wave from plunge (238, 74)
//    - Electric cyan water arc propagation, fire/ember/ash evolution, regrowth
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
uniform uint uFrame;
uniform int uEmitterCount;
uniform vec4 uEmitPos[32];
uniform vec4 uEmitMeta[32];
uniform int uEmitKind[32];

${COMMON_GLSL}

bool isInert(int m)     { return (m == MAT_CLIFF || m == MAT_SKULL); }
bool isAnchored(int m)  { return isInert(m) || m == MAT_WATER || m == MAT_STONE_TILE || m == MAT_RUNE || m == MAT_SHORE; }
bool isFlammable(int m) { return (m == MAT_GRASS || m == MAT_BUSH || m == MAT_MOSS); }
bool isLoose(int m)     { return (m == MAT_EMBER || m == MAT_ASH || m == MAT_ARMOR_SHARD || m == MAT_AMBER); }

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

  // --- 1. Emitters (EV_WATER_EVAPORATE priority pass first!) ---
  if (!isInert(mat) && uEmitterCount > 0) {
    bool evaporated = false;
    for (int i = 0; i < 32; ++i) {
      if (i >= uEmitterCount) break;
      if (uEmitKind[i] != EV_WATER_EVAPORATE) continue;
      if (mat == MAT_WATER) {
        float r = max(uEmitMeta[i].z, 2.0);
        float d = sdSegment(arenaPos, uEmitPos[i].xy, uEmitPos[i].zw);
        if (d < r * 1.02) {
          int nh = int(clamp(250.0 - (d / r) * 35.0, 200.0, 255.0));
          cell = packCell(MAT_SHORE, nh, shade, aux6, 1);
          evaporated = true;
          break;
        }
      }
    }

    if (!evaporated) {
      for (int i = 0; i < 32; ++i) {
        if (i >= uEmitterCount) break;
        vec2 prevP = uEmitPos[i].xy;
        vec2 curP  = uEmitPos[i].zw;
        float r    = max(uEmitMeta[i].z, 2.0);
        int kind   = uEmitKind[i];

        float d = sdSegment(arenaPos, prevP, curP);
        if (d > r * 1.85 && kind != EV_LOL_FLASH && kind != EV_FLASH_ORIGIN && kind != EV_FLASH_DEST) continue;
        float normD = d / r;

        if (mat == MAT_RUNE) {
          if (kind != EV_FOOTSTEP && normD < 1.35) {
            cell = packCell(MAT_RUNE, 255, shade, aux6, (kind == EV_REVIVE_EXPLOSION) ? 2 : 1);
            break;
          }
          continue;
        }

        if (kind == EV_FIREBALL_TRAIL) {
          if (normD < 0.52) {
            if (mat == MAT_WATER) {
              cell = packCell(MAT_WATER, 225, shade, aux6, 1); break;
            } else if (mat == MAT_STONE_TILE) {
              cell = packCell(MAT_STONE_TILE, int(clamp((1.0 - normD) * 190.0, 60.0, 200.0)), shade, aux6, 1); break;
            } else if (rnd < 0.34) {
              cell = packCell(MAT_FIRE, int(clamp((1.0 - normD) * 215.0 + 35.0 * rnd, 85.0, 240.0)), shade, aux6, 1); break;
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
            } else if (splatD < 0.56 && rnd < 0.72 * falloff + 0.14) {
              cell = packCell(MAT_SCORCH, int(190.0 * falloff), int(38.0 + 38.0 * rnd), aux6, 0); break;
            } else if (rnd < 0.78 * falloff) {
              cell = packCell(MAT_FIRE, int(195.0 + 58.0 * rnd), shade, aux6, 1); break;
            } else if (rnd < 0.92 * falloff) {
              cell = packCell(MAT_ASH, 0, int(55.0 + 90.0 * rnd), aux6, 0); break;
            }
          }
        } else if (kind == EV_REVIVE_EXPLOSION) {
          if (normD < 1.15) {
            if (mat == MAT_WATER) {
              cell = packCell(MAT_WATER, 255, shade, aux6, 2); break;
            } else if (mat == MAT_STONE_TILE) {
              cell = packCell(MAT_STONE_TILE, 240, shade, aux6, 2); break;
            } else if (normD < 0.42 && rnd < 0.75) {
              cell = packCell(MAT_SCORCH, int(180.0 * (1.0 - normD)), int(45.0 + 40.0 * rnd), aux6, 0); break;
            } else if (rnd < 0.72) {
              cell = packCell(MAT_EMBER, int(215.0 + 40.0 * rnd), int(200.0 + 55.0 * rnd), 62, 1); break;
            }
          }
        } else if (kind == EV_HEART_PICKUP) {
          if (normD < 1.0 && normD > 0.28 && mat != MAT_WATER && rnd < 0.42) {
            cell = packCell(MAT_EMBER, int(205.0 + 50.0 * rnd), 245, 63, 1); break;
          }
        } else if (kind == EV_NPC_DEATH) {
          vec2 bDir = uEmitMeta[i].xy;
          vec2 blastCenter = curP + bDir * (r * 0.24);
          float splatD = organicBlastNormD(arenaPos, blastCenter, bDir, r * 1.32);
          if (splatD < 1.20 && mat != MAT_WATER && mat != MAT_RUNE) {
            float falloff = clamp(1.0 - splatD * 0.80, 0.0, 1.0);
            float grainMask = valueNoise(arenaPos * 0.34 + curP * 0.17);
            if (rnd < 0.48 * falloff && grainMask > 0.30) {
              cell = packCell(MAT_ASH, 0, int(56.0 + 115.0 * rnd), aux6, 0); break;
            } else if (rnd < 0.70 * falloff && grainMask > 0.46) {
              int isCrimson = (rnd < 0.58 * falloff) ? 60 : 10;
              cell = packCell(MAT_ARMOR_SHARD, int(110.0 + 70.0 * rnd), int(120.0 + 110.0 * rnd), isCrimson, 0); break;
            } else if (mat != MAT_STONE_TILE && splatD < 0.72 && rnd < 0.80 * falloff) {
              cell = packCell(MAT_FIRE, int(165.0 + 85.0 * rnd), shade, aux6, 1); break;
            } else if (mat != MAT_STONE_TILE && splatD < 0.44 && rnd < 0.88 * falloff) {
              cell = packCell(MAT_SCORCH, 130, int(36.0 + 42.0 * rnd), aux6, 0); break;
            }
          }
        } else if (kind == EV_LOL_FLASH) {
          float fd = min(length(arenaPos - prevP), length(arenaPos - curP));
          if (fd < r * 0.88 && rnd < 0.48) {
            cell = (mat == MAT_WATER) ? packCell(MAT_WATER, 225, shade, aux6, 1)
                                      : packCell(MAT_EMBER, int(215.0 + 40.0 * rnd), 250, 63, 1);
            break;
          }
        } else if (kind == EV_FLASH_ORIGIN || kind == EV_FLASH_DEST) {
          vec2 fp = (kind == EV_FLASH_ORIGIN) ? prevP : curP;
          float fd = length(arenaPos - fp);
          if (fd < r * 0.92 && abs(fd - r * 0.55) < r * 0.34 && rnd < 0.45) {
            cell = (mat == MAT_WATER) ? packCell(MAT_WATER, 240, shade, aux6, 1)
                                      : packCell(MAT_EMBER, int(200.0 + 55.0 * rnd), int(200.0 + 55.0 * rnd), 63, 1);
            break;
          }
        } else if (kind == EV_FOOTSTEP) {
          if (normD < 0.85 && mat == MAT_GRASS && rnd < 0.22) {
            cell = packCell(MAT_DIRT, 0, int(90.0 + 55.0 * rnd), aux6, 0); break;
          }
        }
      }
    }
  }

  // Re-unpack after emitters
  mat   = cellMat(cell);
  heat  = cellHeat(cell);
  shade = cellShade(cell);
  aux6  = cellAux6(cell);
  flags = cellFlags(cell);

  // --- 2. Neighborhood scan (4 cardinal + NW upstream) ---
  vec4 nW  = readCell(coord + ivec2(-1,  0));
  vec4 nE  = readCell(coord + ivec2( 1,  0));
  vec4 nN  = readCell(coord + ivec2( 0, -1));
  vec4 nS  = readCell(coord + ivec2( 0,  1));
  vec4 nNW = readCell(coord + ivec2(-1, -1));

  int mW = cellMat(nW), mE = cellMat(nE), mN = cellMat(nN), mS = cellMat(nS), mNW = cellMat(nNW);
  bool touchesWater = (mW == MAT_WATER || mE == MAT_WATER || mN == MAT_WATER || mS == MAT_WATER);

  int maxFireHeat = 0;
  if (mW == MAT_FIRE) maxFireHeat = max(maxFireHeat, cellHeat(nW));
  if (mE == MAT_FIRE) maxFireHeat = max(maxFireHeat, cellHeat(nE));
  if (mN == MAT_FIRE) maxFireHeat = max(maxFireHeat, cellHeat(nN));
  if (mS == MAT_FIRE) maxFireHeat = max(maxFireHeat, cellHeat(nS));

  int maxElecHeat = 0;
  if (mW == MAT_WATER && cellFlags(nW) == 2) maxElecHeat = max(maxElecHeat, cellHeat(nW));
  if (mE == MAT_WATER && cellFlags(nE) == 2) maxElecHeat = max(maxElecHeat, cellHeat(nE));
  if (mN == MAT_WATER && cellFlags(nN) == 2) maxElecHeat = max(maxElecHeat, cellHeat(nN));
  if (mS == MAT_WATER && cellFlags(nS) == 2) maxElecHeat = max(maxElecHeat, cellHeat(nS));

  // --- 3. Cell Evolution ---
  if (mat == MAT_FIRE) {
    if (touchesWater) {
      cell = packCell(MAT_ASH, 40, 70, aux6, 0);
    } else {
      int cool = int(max(1.0, (4.2 + 7.5 * rnd) * dtScale));
      if (heat <= cool) cell = packCell(MAT_EMBER, int(160.0 + 75.0 * rnd), shade, aux6, 0);
      else              cell = packCell(MAT_FIRE, heat - cool, shade, aux6, flags);
    }
  } else if (mat == MAT_EMBER) {
    if (touchesWater) {
      cell = packCell(MAT_ASH, 20, 60, aux6, 0);
    } else {
      int cool = int(max(1.0, (2.4 + 4.0 * rnd) * dtScale));
      if (heat <= cool) cell = packCell(MAT_ASH, 0, int(45.0 + 45.0 * rnd), aux6, 0);
      else              cell = packCell(MAT_EMBER, heat - cool, shade, aux6, flags);
    }
  } else if (mat == MAT_WATER) {
    if (maxElecHeat > 28 && heat < maxElecHeat - 10) {
      cell = packCell(MAT_WATER, maxElecHeat - 10, shade, aux6, 2);
    } else if (flags == 2) {
      int cool = int(max(1.0, 9.0 * dtScale));
      cell = (heat <= cool) ? packCell(MAT_WATER, 0, shade, aux6, 0) : packCell(MAT_WATER, heat - cool, shade, aux6, 2);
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
  } else if (mat == MAT_SCORCH && heat > 1 && rnd < 0.35 * dtScale) {
    cell = packCell(MAT_SCORCH, heat - 1, shade, aux6, 0);
  } else if (isFlammable(mat) && maxFireHeat > 110) {
    float chance = (mat == MAT_BUSH ? 0.14 : 0.055) * dtScale;
    if (rnd < chance) {
      cell = packCell(MAT_FIRE, int(155.0 + 90.0 * rnd), shade, aux6, 1);
    }
  }

  // --- 3b. Fluid-coupled Ash & Shard Scattering (footstep kicks & blast wakes!) ---
  {
    vec2 fVel = (texture(uVelTex, vUv).rg - 0.5) * 84.0;
    float fSpd = length(fVel);
    if (fSpd > 1.85 && !isAnchored(cellMat(cell))) {
      ivec2 stepDir = ivec2(
        (abs(fVel.x) > abs(fVel.y) * 0.45) ? (fVel.x > 0.0 ? 1 : -1) : 0,
        (abs(fVel.y) > abs(fVel.x) * 0.45) ? (fVel.y > 0.0 ? 1 : -1) : 0
      );
      if (stepDir != ivec2(0)) {
        float advProb = clamp((fSpd - 1.65) * 0.11 * dtScale, 0.0, 0.72);
        vec4 upwind = readCell(coord - stepDir);
        int upMat = cellMat(upwind);
        int curMat = cellMat(cell);
        if (isLoose(upMat) && !isLoose(curMat) && rnd < advProb) {
          cell = upwind;
        } else if (isLoose(curMat) && !isAnchored(cellMat(readCell(coord + stepDir))) && rnd < advProb * 0.78) {
          vec4 baseC = texelFetch(uGroundBaseTex, coord, 0);
          if (cellMat(baseC) != MAT_WATER) cell = baseC;
        }
      }
    }
  }

  // --- 4. Progressive Downstream Waterfall Refill (never random-regrows MAT_WATER!) ---
  mat = cellMat(cell);
  heat = cellHeat(cell);
  if (mat != MAT_WATER && mat != MAT_FIRE) {
    vec4 baseCell = texelFetch(uGroundBaseTex, coord, 0);
    if (cellMat(baseCell) == MAT_WATER) {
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
    } else if (mat != MAT_EMBER && heat < 24) {
      bool isDebris = (mat == MAT_ASH || mat == MAT_ARMOR_SHARD);
      float healRate = isDebris ? 0.014 : 0.055;
      if (fract(rnd * 61.7 + rnd2 * 19.3) < uDt * healRate) {
        cell = baseCell;
      }
    }
  }

  outSand = cell;
}
`;

// ============================================================================
// 7. Master HD-2D 2.5D Perspective Compositor -> uHdr (RGBA16F or scaled RGBA8)
// ============================================================================
export const COMPOSITE_FS = `#version 300 es
precision highp float;
precision highp int;
in vec2 vUv;
out vec4 outHdr;

uniform sampler2D uSandTex;
uniform sampler2D uLightTex;
uniform sampler2D uVelTex;
uniform sampler2D uDyeTex;
uniform sampler2D uSpriteAlbedo;
uniform sampler2D uSpriteNormal;

uniform vec2 uSimDim;       // output resolution (e.g. 1280x720)
uniform ivec2 uSandDim;     // sand texture resolution (640x360)
uniform float uTime;
uniform float uHdrEncodeScale; // 1.0 for RGBA16F, 1.0/3.6 for RGBA8 fallback

uniform vec2 uShakeUv;
uniform vec2 uPlayerPos;
uniform vec2 uCursorPos;
uniform int uPlayerAlive;

uniform vec2 uMoveMarkerPos;
uniform float uMoveMarkerAlpha;

uniform vec2 uFlashGhostPos;
uniform float uFlashGhostAlpha;
uniform float uPlayerInvuln;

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

// Characters (Hero + up to 23 NPCs):
//   uCharPos[i]  = (pos.x, pos.y, facing.x, facing.y)
//   uCharMeta[i] = (radius, animPhase, kind [0=hero,1=npc], flags)
uniform int uCharCount;
uniform vec4 uCharPos[24];
uniform vec4 uCharMeta[24];

// Active Q Projectiles (up to 24):
//   uProjPos[i]  = (pos.x, pos.y, facing.x, facing.y)
//   uProjMeta[i] = (radius, flags, 0, 0)
uniform int uProjCount;
uniform vec4 uProjPos[24];
uniform vec4 uProjMeta[24];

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

float evalVoxelScenery(vec2 p, bool checkFalls, bool checkCols, bool checkTrees, out int vKind, out vec4 vInfo) {
  vKind = 0;
  vInfo = vec4(0.0);
  float bestH = 0.0;

  if (checkFalls) {
    vec2 vpF = floor(p / 2.4) * 2.4 + 1.2;
    float isFalls = 0.0;
    float fh = evalWaterfallOutcropH(vpF, isFalls);
    if (fh > bestH) {
      bestH = fh;
      vKind = 1;
      vInfo = vec4(isFalls, (vpF.x - kWaterfallDrop.x) / 18.0, (vpF.y - kWaterfallOrigin.y) / 40.0, 0.0);
    }
  }

  if (checkCols) {
    vec2 vpC = floor(p / 2.0) * 2.0 + 1.0;
    for (int ci = 0; ci < 2; ++ci) {
      vec2 rel = vpC - kFallenColPos[ci];
      if (abs(rel.x) > 26.0 || abs(rel.y) > 26.0) continue;
      vec2 dir = kFallenColDir[ci];
      vec2 perp = vec2(-dir.y, dir.x);
      float along = dot(rel, dir);
      float across = dot(rel, perp);
      if (abs(along) < 23.0 && abs(across) < 9.5) {
        float endBreak = 22.0 + 2.5 * sin(across * 0.6 + float(ci) * 3.0);
        if (abs(along) < endBreak) {
          float nr = abs(across) / 9.2;
          float cylH = sqrt(max(0.0, 1.0 - nr * nr)) * 12.0;
          float flute = sin(across * 1.45) * 0.65;
          float stepH = max(2.0, floor((cylH + flute) / 2.0) * 2.0);
          if (stepH > bestH) {
            bestH = stepH;
            vKind = 4;
            vInfo = vec4(along / 23.0, across / 9.2, float(ci), flute);
          }
        }
      }
    }
  }

  if (checkTrees) {
    vec2 vpT = floor(p / 2.6) * 2.6 + 1.3;
    for (int t = 0; t < 10; ++t) {
      vec2 dp = vpT - kGladeTreePos[t];
      float rSq = dot(dp, dp);
      if (rSq < 42.0 * 42.0) {
        float r = sqrt(rSq);
        float ang = atan(dp.y, dp.x);
        float lobes = 1.0 + 0.14 * sin(ang * 5.0 + float(t) * 1.7) + 0.08 * cos(ang * 8.0 - float(t));
        float tr = r / lobes;
        float treeH = 0.0;
        if (tr < 35.0) {
          float lump = hashFloat(uvec3(uvec2(ivec2(floor(vpT / 7.5)) + 400), uint(t)));
          float dome = sqrt(max(0.0, 1.0 - (tr * tr) / (35.0 * 35.0)));
          treeH = 14.0 + floor((dome * 30.0 + lump * 6.0) / 2.5) * 2.5;
        }
        if (treeH > bestH) {
          bestH = treeH;
          vKind = 2;
          vInfo = vec4(tr / 35.0, float(t), ang, 0.0);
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
  if (mat == MAT_MOSS) {
    return mix(vec3(0.014, 0.056, 0.032), vec3(0.058, 0.155, 0.062), sh);
  }
  if (mat == MAT_DIRT) {
    return mix(vec3(0.052, 0.042, 0.034), vec3(0.165, 0.122, 0.082), sh * 0.84 + aux * 0.16);
  }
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
    if (auxRaw >= 50) {
      col = mix(col, vec3(0.32, 0.20, 0.055), 0.80);
    }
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
  if (mat == MAT_BUSH)  return mix(vec3(0.010, 0.042, 0.028), vec3(0.042, 0.120, 0.052), sh);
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
    col = mix(col, vec3(0.42, 0.66, 0.70), rimFoam * 0.52);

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
    ivec2 offs[4] = ivec2[4](ivec2(1, 0), ivec2(-1, 0), ivec2(0, 1), ivec2(0, -1));
    for (int i = 0; i < 4; ++i) {
      int nm = cellMat(texelFetch(uSandTex, clamp(sandCoord + offs[i], ivec2(0), uSandDim - ivec2(1)), 0));
      if (nm == MAT_FIRE || nm == MAT_EMBER) core += 0.25;
    }
    float flick = 0.90 + 0.18 * sin(uTime * 24.0 + sh * 31.0);
    float temp = clamp(0.18 + 0.52 * core + 0.32 * heat, 0.0, 1.0);
    pureEmissiveCol = fireColour(temp) * (1.25 + 0.55 * temp) * flick;
    emissive = 1.20 + temp * 1.10;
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
    return (auxRaw > 32) ? vec3(0.58, 0.04, 0.06) * (0.65 + 0.35 * sh) : vec3(0.42, 0.32, 0.20) * (0.65 + 0.35 * sh);
  }
  if (mat == MAT_SKULL) {
    return (auxRaw < 12) ? vec3(0.02, 0.02, 0.025) : mix(vec3(0.32, 0.30, 0.24), vec3(0.56, 0.52, 0.42), sh);
  }
  return vec3(0.04, 0.11, 0.06);
}

vec3 evalDynamicLights(vec2 arenaPos, out vec2 domLightDir) {
  vec3 light = vec3(0.0);
  vec2 dirAccum = vec2(0.0);

  if (uPlayerAlive != 0) {
    vec2 dpV = arenaPos - uPlayerPos;
    float dpSq = dot(dpV, dpV);
    if (dpSq < 140.0 * 140.0) {
      float fade = smoothstep(140.0, 55.0, sqrt(dpSq));
      float att = (1.0 / (1.0 + dpSq / (46.0 * 46.0))) * fade;
      light += vec3(0.14, 0.36, 0.62) * att * 0.42;
      dirAccum += normalize(uPlayerPos - arenaPos + vec2(1e-4)) * (att * 0.3);
    }
  }

  if (uFlashGhostAlpha > 0.02) {
    vec3 fc = vec3(0.35, 1.45, 2.25);
    for (int k = 0; k < 2; ++k) {
      vec2 pt = (k == 0) ? uFlashGhostPos : uPlayerPos;
      vec2 dV = arenaPos - pt;
      float dSq = dot(dV, dV);
      if (dSq < 210.0 * 210.0) {
        float fade = smoothstep(210.0, 70.0, sqrt(dSq));
        float att = (1.0 / (1.0 + dSq / (58.0 * 58.0))) * fade * uFlashGhostAlpha;
        light += fc * att * 1.15;
        dirAccum += normalize(-dV + vec2(1e-4)) * att;
      }
    }
  }

  if (uLolFlashAlpha > 0.02) {
    vec3 lfc = vec3(1.85, 1.55, 0.48);
    for (int k = 0; k < 2; ++k) {
      vec2 pt = (k == 0) ? uLolFlashOriginPos : uLolFlashDestPos;
      vec2 dV = arenaPos - pt;
      float dSq = dot(dV, dV);
      if (dSq < 195.0 * 195.0) {
        float fade = smoothstep(195.0, 52.0, sqrt(dSq));
        float att = (1.0 / (1.0 + dSq / (48.0 * 48.0))) * fade * uLolFlashAlpha;
        light += lfc * att * 1.25;
        dirAccum += normalize(-dV + vec2(1e-4)) * att;
      }
    }
  }

  if (uChaosRingAlpha > 0.02) {
    vec2 dcV = arenaPos - uChaosRingPos;
    float maxC = uChaosBlastRadius * 1.35;
    float dcSq = dot(dcV, dcV);
    if (dcSq < maxC * maxC) {
      float fade = smoothstep(maxC, maxC * 0.28, sqrt(dcSq));
      float att = (1.0 / (1.0 + dcSq / (95.0 * 95.0))) * fade * uChaosRingAlpha;
      light += vec3(1.85, 0.52, 0.12) * att * 1.35;
      dirAccum += normalize(-dcV + vec2(1e-4)) * (att * 1.4);
    }
  }

  if (uReviveAlpha > 0.02) {
    vec2 drV = arenaPos - uRevivePos;
    float drSq = dot(drV, drV);
    if (drSq < 480.0 * 480.0) {
      float fade = smoothstep(480.0, 140.0, sqrt(drSq));
      float att = (1.0 / (1.0 + drSq / (155.0 * 155.0))) * fade * uReviveAlpha;
      light += vec3(0.32, 1.45, 2.35) * att * 1.75;
      dirAccum += normalize(-drV + vec2(1e-4)) * (att * 1.6);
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

  if (uHasHeart != 0) {
    vec2 dV = arenaPos - uHeartPos;
    float dSq = dot(dV, dV);
    if (dSq < 240.0 * 240.0) {
      float pulse = 0.85 + 0.35 * sin(uTime * 6.5);
      float edgeFade = smoothstep(240.0, 65.0, sqrt(dSq));
      float att = (1.0 / (1.0 + dSq / (75.0 * 75.0))) * edgeFade;
      light += mix(vec3(1.95, 0.16, 0.42), vec3(1.85, 1.25, 0.25), 0.35) * att * pulse * 1.35;
      dirAccum += normalize(-dV + vec2(1e-4)) * (att * 1.1);
    }
  }

  for (int i = 0; i < 24; ++i) {
    if (i >= uProjCount) break;
    vec2 pp = uProjPos[i].xy;
    vec2 dV = arenaPos - pp;
    float distSq = dot(dV, dV);
    if (distSq < 225.0 * 225.0) {
      float dist = sqrt(distSq);
      float edgeFade = smoothstep(225.0, 54.0, dist);
      float att = (1.0 / (1.0 + distSq / (58.0 * 58.0))) * edgeFade;
      light += vec3(1.85, 0.68, 0.14) * (1.40 * att);
      dirAccum += normalize(-dV + vec2(1e-4)) * (1.40 * att);
    }
  }

  float dl = length(dirAccum);
  domLightDir = (dl > 1e-3) ? (dirAccum / dl) : kToKeyLight;
  return light;
}

vec2 atlasUvAA(ivec2 cell, vec2 localTexel, float invD) {
  float w = kArenaW / (uSimDim.x * invD) * 0.85;
  vec2 fl = floor(localTexel + 0.5);
  vec2 fr = fract(localTexel + 0.5);
  fr = smoothstep(vec2(0.5 - 0.5 * w), vec2(0.5 + 0.5 * w), fr);
  vec2 pix = clamp(fl + fr - 0.5, vec2(0.5), vec2(63.5));
  return (vec2(cell * 64) + pix) / vec2(1024.0, 512.0);
}

vec4 evalAtlasCharacter(
  vec2 suv,
  vec2 pos,
  vec2 facing,
  float animPhase,
  int kind,
  int flags,
  out vec3 nrm,
  out float emMask,
  out float matTag
) {
  nrm = vec3(0.0, 0.0, 1.0);
  emMask = 0.0;
  matTag = 0.5;

  float baseZ = (kind == 5) ? (6.0 + sin(uTime * 5.2) * 3.8) : 0.0;
  float invD;
  vec2 footUv = projectArenaToScreenUv(pos, baseZ, invD);

  vec2 delta = suv - footUv;
  float lx = (delta.x * kArenaW)  / (kCamScaleX * invD);
  float lz = (-delta.y * kArenaH) / (kCamLiftZ  * invD);
  if (abs(lx) > 34.0 || lz < -6.0 || lz > 50.0) return vec4(0.0);

  const float kTexScale = 0.86;
  float tx = lx / kTexScale;
  float tz = lz / kTexScale;

  if (kind == 5) {
    int spinF = int(floor(uTime * 6.5)) & 7;
    float beat = 1.0 + 0.09 * pow(max(0.0, sin(uTime * 6.5)), 2.0);
    vec2 tLoc = vec2(tx / beat + 32.0, (tz - 24.0) / beat + 32.0);
    vec4 alb = vec4(0.0);
    if (tLoc.x >= 1.0 && tLoc.x <= 63.0 && tLoc.y >= 1.0 && tLoc.y <= 63.0) {
      vec2 uv = atlasUvAA(ivec2(spinF, 6), tLoc, invD);
      alb = textureLod(uSpriteAlbedo, uv, 0.0);
      vec4 nm = textureLod(uSpriteNormal, uv, 0.0);
      alb.rgb *= alb.rgb;
      nrm.xy = nm.xy * 2.0 - 1.0;
      nrm.z = sqrt(max(0.0, 1.0 - dot(nrm.xy, nrm.xy)));
      emMask = nm.z;
      matTag = nm.w;
    }
    for (int s = 0; s < 2; ++s) {
      float a = uTime * 3.4 + float(s) * 3.14159265;
      vec2 sp = vec2(cos(a) * 19.5, 24.0 + sin(a) * 7.5);
      float dShard = abs(tx - sp.x) + abs(tz - sp.y) * 0.72;
      if (dShard < 3.4) {
        bool rim = (dShard > 2.2);
        alb = vec4(rim ? vec3(0.01, 0.005, 0.015) : vec3(1.15, 0.04, 0.16), 1.0);
        emMask = rim ? 0.0 : 1.0;
        matTag = rim ? 0.0 : 1.0;
      }
    }
    return alb;
  }

  float fs = (facing.x >= -0.05) ? 1.0 : -1.0;
  float ftx = tx * fs;
  int runFr = int(floor(animPhase / 6.2831853 * 8.0)) & 7;
  bool isHero = (kind == 0);
  bool isBackFacing = (facing.y < -0.35);
  bool isDying = (!isHero && (flags & 512) != 0);
  float deathT = isDying ? (float((flags >> 10) & 255) / 255.0) : 0.0;
  if (isDying) {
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

    float flashPoseAlpha = max(uFlashGhostAlpha, uLolFlashAlpha);
    if (flashPoseAlpha > 0.60) {
      int ffr = clamp(int((1.0 - flashPoseAlpha) * 7.5), 0, 2);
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
    cell = ivec2(runFr + (isBackFacing ? 8 : 0), 3 + variant);
  }

  vec4 alb = vec4(0.0);

  // Live wind-reactive Hero cape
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

  // Lancer spear behind body when facing North
  bool spearBehind = (!isHero && facing.y < -0.35);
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
    vec2 uv = atlasUvAA(cell, tLoc, invD);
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

  if (!isHero && !spearBehind) {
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

  // Pixel-Voxel Hit-Flash & Incandescent Burn-Through Dissolve for Dying Lancers!
  if (isDying && alb.a > 0.32) {
    float seedF = float((flags >> 2) & 63);
    vec2 torsoRel = vec2(tx, tz - 19.0);
    float dTorso = length(torsoRel);
    float coreBias = 1.0 - clamp(dTorso / 24.0, 0.0, 1.0);
    float burnN = valueNoise(vec2(ftx + 32.0, tz + 8.0) * 0.30 + vec2(seedF * 5.7, 2.3)) * 0.66
                + coreBias * 0.34;
    float dissolve = smoothstep(0.24, 0.90, deathT);
    if (burnN < dissolve) {
      alb = vec4(0.0);
      emMask = 0.0;
    } else {
      float hitFlash = smoothstep(0.30, 0.0, deathT);
      float edgeBand = 1.0 - smoothstep(0.0, 0.28, burnN - dissolve);
      float charAmt = smoothstep(0.18, 0.68, deathT);
      vec3 charred = mix(alb.rgb, vec3(0.025, 0.018, 0.020), charAmt * 0.82);
      vec3 edgeFire = fireColour(clamp(0.45 + 0.55 * edgeBand, 0.0, 1.0)) * (1.55 + 0.85 * edgeBand);
      vec3 col = mix(charred, edgeFire, edgeBand * smoothstep(0.14, 0.36, deathT));
      col = mix(col, vec3(2.85, 2.25, 1.25), hitFlash * 0.92);
      alb.rgb = col;
      emMask = max(emMask, max(hitFlash, edgeBand * smoothstep(0.14, 0.36, deathT)));
      if (hitFlash > 0.25 || edgeBand > 0.35) matTag = 1.0;
    }
  }

  return alb;
}

vec4 evalBrazier25D(vec2 suv, vec2 bPos, int bIdx, out float bEmissive) {
  bEmissive = 0.0;
  float invD;
  vec2 footUv = projectArenaToScreenUv(bPos, 0.0, invD);
  vec2 delta = suv - footUv;
  float lx = (delta.x * kArenaW)  / (kCamScaleX * invD);
  float lz = (-delta.y * kArenaH) / (kCamLiftZ  * invD);
  if (abs(lx) > 18.0 || lz < -4.0 || lz > 36.0) return vec4(0.0);

  vec4 outC = vec4(0.0);
  vec2 tLoc = vec2(lx / 0.85 + 32.0, lz / 0.85 + 8.0);
  if (tLoc.x >= 1.0 && tLoc.x <= 63.0 && tLoc.y >= 1.0 && tLoc.y <= 34.0) {
    vec2 uv = atlasUvAA(ivec2(8, 6), tLoc, invD);
    vec4 sA = textureLod(uSpriteAlbedo, uv, 0.0);
    if (sA.a > 0.35) {
      vec4 sN = textureLod(uSpriteNormal, uv, 0.0);
      sA.rgb *= sA.rgb;
      vec3 nrm = normalize(vec3(sN.xy * 2.0 - 1.0, 0.6));
      float key = 0.55 + 0.45 * clamp(dot(nrm, normalize(vec3(-0.6, 0.6, 0.5))), 0.0, 1.0);
      outC = vec4(sA.rgb * (kSkyFillCol + kBrazierCol * 0.45 * key) + sA.rgb * sN.z * 1.4, sA.a);
      bEmissive = sN.z;
    }
  }

  if (lz >= 10.0 && lz <= 31.0 && abs(lx) < 11.0) {
    float px = floor(lx / 1.35 + 0.5) * 1.35;
    float pz = floor((lz - 12.0) / 1.35 + 0.5) * 1.35;
    float h = pz / 16.5;
    if (h >= -0.1 && h <= 1.08) {
      float tStep = floor(uTime * 18.0) / 18.0;
      float rise = pz * 0.22 - tStep * 9.0 + float(bIdx) * 5.7;
      float sway = sin(pz * 0.16 - tStep * 7.5 + float(bIdx) * 2.1) * (0.9 + 2.4 * max(h, 0.0));
      float n = valueNoise(vec2((px - sway) * 0.28, rise)) * 0.7 + valueNoise(vec2((px - sway) * 0.55 + 3.1, rise * 1.8)) * 0.3;
      float w = 7.2 * pow(max(0.0, 1.0 - max(h, 0.0) * 0.92), 0.76);
      float d = (1.0 - abs(px - sway) / max(w, 0.5)) * smoothstep(-0.15, 0.08, h) - max(h, 0.0) * 0.28 + (n - 0.5) * (0.28 + 0.42 * max(h, 0.0));
      if (d > 0.10) {
        float temp = clamp((d - 0.10) * 1.35, 0.0, 1.0);
        outC = vec4(fireColour(temp) * (1.20 + 0.85 * temp), 1.0);
        bEmissive = 1.0;
      }
    }
  }
  return outC;
}

vec3 shadeAtlasEntity(
  vec4 alb, vec3 nrm, float emMask, float matTag,
  bool isHero, bool isHeart, bool isInvuln,
  vec3 dynLight, vec2 domLightDir, vec4 staticLight,
  float flickA, float flickB, out float outEmissive
) {
  outEmissive = emMask;
  if (matTag < 0.08) {
    outEmissive = 0.0;
    return alb.rgb;
  }
  if (isHeart) {
    vec3 keyD = normalize(vec3(-0.55, 0.65, 0.52));
    float spec = pow(max(0.0, dot(nrm, keyD)), 6.0);
    outEmissive = max(0.75, emMask);
    return alb.rgb * (0.95 + 0.85 * emMask) + vec3(1.5, 1.0, 1.1) * spec * 0.55;
  }

  if (matTag >= 0.96 && emMask > 0.20) {
    outEmissive = emMask;
    return alb.rgb;
  }

  vec3 keyDir = normalize(vec3(kToKeyLight.x, -kToKeyLight.y, 0.68));
  float ndl = clamp(dot(nrm, keyDir) * 0.5 + 0.5, 0.0, 1.0);
  float celKey = floor(ndl * 4.0 + 0.5) / 4.0;
  vec3 dynDir3 = normalize(vec3(domLightDir.x, -domLightDir.y, 0.45));
  float dynDot = 0.35 + 0.65 * max(dot(nrm, dynDir3), 0.0);

  vec3 brazierL = kBrazierCol * (staticLight.g * flickA + staticLight.b * flickB) * 0.65;
  vec3 ambL = kSkyFillCol * 1.40 + kKeyLightCol * celKey * mix(0.38, 0.84, staticLight.r) + brazierL;
  vec3 totalL = clamp(ambL, vec3(0.32), vec3(1.06)) + min(dynLight * 0.38 * dynDot, vec3(0.75));

  vec3 specCol = vec3(0.0);
  if (matTag > 0.42 && matTag < 0.88) {
    vec3 halfV = normalize(keyDir + vec3(0.0, 0.0, 1.0));
    float sp = pow(max(0.0, dot(nrm, halfV)), 12.0);
    specCol = mix(vec3(0.75, 0.85, 0.98), vec3(1.0, 0.82, 0.38), step(0.65, matTag)) * sp * 0.42;
  }

  float rimMask = smoothstep(0.50, 0.96, 1.0 - nrm.z) * smoothstep(-0.15, 0.65, nrm.y - nrm.x * 0.45);
  vec3 rimCol = isHero ? vec3(0.36, 0.72, 1.00) : vec3(0.95, 0.42, 0.16);
  vec3 lit = alb.rgb * totalL + specCol + rimCol * rimMask * 0.38 + alb.rgb * emMask * 1.65;

  if (isInvuln) {
    lit = mix(lit, vec3(1.55, 1.32, 0.36), 0.34);
    outEmissive = max(emMask, 0.95);
  }
  return lit;
}

void main() {
  // Screen UV with top=0, bottom=1 (1:1 with desktop Vulkan & screenToArena!)
  vec2 suv = vec2(vUv.x, 1.0 - vUv.y) + uShakeUv;
  float baseInvD;
  vec2 groundArena = unprojectScreenToArena(suv, baseInvD);

  float flickA = 0.90 + 0.14 * sin(uTime * 11.5) + 0.06 * sin(uTime * 23.0);
  float flickB = 0.90 + 0.14 * sin(uTime * 10.2 + 2.1) + 0.06 * cos(uTime * 21.5);

  // Quick AABB flags so central clearing pixels skip voxel raymarching completely!
  bool checkFalls = (groundArena.x >= 115.0 && groundArena.x <= 305.0 && groundArena.y >= -65.0 && groundArena.y <= 98.0);
  bool checkCols  = (groundArena.x >= 862.0 && groundArena.y >= 245.0 && groundArena.y <= 345.0) ||
                    (groundArena.x >= 225.0 && groundArena.x <= 315.0 && groundArena.y >= 460.0);
  bool checkTrees = (groundArena.y <= 115.0 && (groundArena.x <= 155.0 || groundArena.x >= 805.0)) ||
                    (groundArena.y >= 445.0 && (groundArena.x <= 255.0 || groundArena.x >= 705.0));

  bool hitVoxel = false;
  int hitKind = 0;
  vec4 hitInfo = vec4(0.0);
  vec2 hitArena = groundArena;
  float hitZ = 0.0;
  bool hitTopFace = true;

  if (checkFalls || checkCols || checkTrees) {
    float kMaxZ = checkTrees ? 48.0 : (checkFalls ? 38.0 : 14.0);
    int kSteps  = checkTrees ? 18   : (checkFalls ? 15   : 7);
    float kStepZ = kMaxZ / float(kSteps);
    float prevZ = kMaxZ;
    for (int s = 0; s <= 18; ++s) {
      if (s > kSteps) break;
      float z = kMaxZ - float(s) * kStepZ;
      vec2 raySuv = vec2(suv.x, suv.y + (z / kArenaH) * (kCamLiftZ * baseInvD));
      float tmpInvD;
      vec2 sampleArena = unprojectScreenToArena(raySuv, tmpInvD);
      int vk;
      vec4 vi;
      float h = evalVoxelScenery(sampleArena, checkFalls, checkCols, checkTrees, vk, vi);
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
  float terrainDepthY = groundArena.y;
  bool inGround = (groundArena.x >= 0.0 && groundArena.x <= kArenaW &&
                   groundArena.y >= 0.0 && groundArena.y <= kArenaH);
  vec2 fluidUv = clamp(groundArena / vec2(kArenaW, kArenaH), vec2(0.002), vec2(0.998));
  vec4 fluidDyeGround = texture(uDyeTex, fluidUv) * 4.0;

  if (hitVoxel) {
    terrainDepthY = hitArena.y;
    vec2 qHit = floor(hitArena / 2.2) * 2.2;
    float grain = hashFloat(uvec3(uvec2(ivec2(qHit + 600.0)), uint(max(hitZ, 0.0) * 3.0) + 19u));
    vec3 vAlbedo = vec3(0.16);
    vec3 vEmissiveCol = vec3(0.0);
    float vEmMask = 0.0;

    if (hitKind == 1) {
      if (hitInfo.x > 0.5) {
        float uFall = hitInfo.y;
        float flow = hitZ * 0.30 + uTime * 13.5;
        float streak = valueNoise(vec2(uFall * 8.5, flow)) * 0.65 + valueNoise(vec2(uFall * 17.0 + 3.1, flow * 1.7)) * 0.35;
        float edgeFoam = smoothstep(0.62, 0.98, abs(uFall));
        float plungeFoam = smoothstep(8.5, 1.5, hitZ);
        float foam = clamp(smoothstep(0.58, 0.90, streak) + edgeFoam * 0.45 + plungeFoam * 0.78, 0.0, 1.0);
        vAlbedo = mix(mix(vec3(0.03, 0.19, 0.27), vec3(0.14, 0.44, 0.52), streak), vec3(0.62, 0.84, 0.90), foam);
        vEmissiveCol = vec3(0.12, 0.28, 0.34) * foam * 0.42;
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
    } else if (hitKind == 4) {
      float flute = hitInfo.w;
      vec3 colStone = mix(vec3(0.095, 0.110, 0.128), vec3(0.220, 0.232, 0.235), (hitTopFace ? 0.85 : 0.35) * (0.78 + 0.22 * grain) + flute * 0.12);
      float mossM = step(0.54, valueNoise(hitArena * 0.11 + vec2(3.1, 7.2))) * (hitTopFace ? 0.85 : 0.30);
      vAlbedo = mix(colStone, vec3(0.042, 0.135, 0.048), mossM);
    }

    vec2 hitUv = clamp(hitArena / vec2(kArenaW, kArenaH), vec2(0.002), vec2(0.998));
    vec4 sL = texture(uLightTex, hitUv);
    vec3 brazierL = kBrazierCol * (sL.g * flickA + sL.b * flickB) * 0.75;
    vec3 amb = kSkyFillCol * (hitTopFace ? 1.45 : 1.05) + kKeyLightCol * (hitTopFace ? 0.88 : 0.28) * sL.r + brazierL;
    vec2 domD;
    vec3 dynL = evalDynamicLights(hitArena, domD);
    vec4 hitDye = texture(uDyeTex, hitUv) * 4.0;
    hdr = vAlbedo * (amb + dynL * 0.85 + flameTone(hitDye.rgb) * 0.55) + vEmissiveCol;
    bloomMask = vEmMask;
  } else if (inGround) {
    ivec2 rawCoord = clamp(ivec2(fluidUv * vec2(uSandDim)), ivec2(0), uSandDim - ivec2(1));
    vec4 rawCell = texelFetch(uSandTex, rawCoord, 0);
    int rawMat = cellMat(rawCell);

    ivec2 sandCoord = rawCoord;
    vec4 cell = rawCell;
    if (rawMat == MAT_GRASS || rawMat == MAT_BUSH || rawMat == MAT_MOSS) {
      vec2 bend = clamp(decodeVel(texture(uVelTex, fluidUv).rg) * 0.20, vec2(-3.5), vec2(3.5));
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
    for (int i = 0; i < 24; ++i) {
      if (i >= uCharCount) break;
      vec2 ep = uCharPos[i].xy;
      vec2 dd = groundArena - (ep + vec2(6.0, 5.0));
      if (abs(dd.x) < 28.0 && abs(dd.y) < 24.0) {
        vec2 shD = vec2(dot(dd, vec2(0.78, 0.62)) / 15.5, dot(dd, vec2(-0.62, 0.78)) / 8.5);
        float sh = smoothstep(1.12, 0.32, length(shD));
        entShadow = min(entShadow, 1.0 - sh * 0.62);
      }
      int cKind = int(uCharMeta[i].z + 0.5);
      int cFlags = int(uCharMeta[i].w + 0.5);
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
    vec3 brazierL = kBrazierCol * (sL.g * flickA + sL.b * flickB) * 0.92;
    vec3 baseLight = (kSkyFillCol * (0.95 + 0.35 * gladePool) * sL.a + kKeyLightCol * sunVis * (0.65 + 0.35 * gladePool) + brazierL) * entShadow;

    vec2 domD;
    vec3 dynL = evalDynamicLights(groundArena, domD);
    float fluidEdge = smoothstep(0.0, 22.0, min(min(groundArena.x, kArenaW - groundArena.x),
                                                min(groundArena.y, kArenaH - groundArena.y)));
    vec3 litGround = clampGroundLuminance(albedo * (baseLight + dynL + flameTone(fluidDyeGround.rgb) * 0.48 * fluidEdge));

    hdr = litGround + pureEmCol;
    bloomMask = clamp(matEmissive, 0.0, 1.0);
    if (wadeRipple > 0.01) {
      hdr += vec3(0.45, 0.92, 1.05) * wadeRipple * 0.75;
      bloomMask = max(bloomMask, wadeRipple * 0.28);
    }

    // Tactical ground overlays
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

    // Tactical golden cursor reticle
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
    // Seamless Open-360° Outer Woodland Extension
    vec2 qOut = floor(groundArena / 1.8) * 1.8;
    float grain = hashFloat(uvec3(uvec2(ivec2(qOut + 500.0)), 91u));
    float nBig  = fbm(qOut * 0.011 + vec2(3.2, 7.4));
    float nMid  = fbm(qOut * 0.036 + vec2(12.1, 4.9));
    float nFine = valueNoise(qOut * 0.16);
    float tuft  = valueNoise(floor(groundArena / 3.0) * 0.32 + vec2(5.1, 9.7));
    float shOut = clamp(0.26 + 0.44 * nMid + 0.18 * tuft + 0.12 * grain, 0.0, 1.0);
    float auxOut = clamp(0.25 + 0.58 * nFine, 0.0, 1.0);

    float distOut = max(max(-groundArena.x, groundArena.x - kArenaW),
                        max(-groundArena.y, groundArena.y - kArenaH));
    float fadeWoods = exp(-distOut / 95.0);

    float gust = 0.5 + 0.5 * sin(groundArena.x * 0.022 + groundArena.y * 0.032 - uTime * 1.35);
    vec3 outAlb = mix(vec3(0.016, 0.068, 0.046), vec3(0.046, 0.145, 0.072), smoothstep(0.10, 0.85, shOut));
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

    if (groundArena.y < 25.0) {
      float creek = sdSegment(groundArena, vec2(150.0, -70.0), vec2(236.0, 32.0)) - 13.0 + (nMid - 0.5) * 8.0;
      if (creek < 0.0) {
        float ca = smoothstep(0.75, 0.96, evalCaustic(groundArena * 0.22 - vec2(0.0, uTime * 8.0), uTime));
        outAlb = mix(vec3(0.025, 0.14, 0.20), vec3(0.24, 0.54, 0.62), ca * 0.65);
      }
    }

    vec2 guv = clamp(groundArena / vec2(kArenaW, kArenaH), vec2(0.0), vec2(1.0));
    float gladePool = exp(-dot((guv - vec2(0.5)) * vec2(1.15, 1.10), (guv - vec2(0.5)) * vec2(1.15, 1.10))) * fadeWoods;
    vec4 sL = texture(uLightTex, fluidUv);
    vec3 brazierL = kBrazierCol * (sL.g * flickA + sL.b * flickB) * 0.92 * fadeWoods;
    vec3 woodsLight = kSkyFillCol * (0.95 + 0.35 * gladePool) * sL.a * (0.35 + 0.65 * fadeWoods)
                    + kKeyLightCol * sL.r * (0.65 + 0.35 * gladePool) * fadeWoods + brazierL;
    hdr = clampGroundLuminance(outAlb * woodsLight);
  }

  // Sheer Fluid Smoke + Diagonal Twilight God Rays STRICTLY BEHIND sprites!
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
      float smokeDensity = clamp(plumeDye.a * 0.11, 0.0, 0.20);
      vec3 softFlame = flameTone(plumeDye.rgb);
      hdr = mix(hdr, vec3(0.045, 0.068, 0.095) + softFlame * 0.22, smokeDensity);
      hdr += softFlame * 0.30;
      bloomMask = max(bloomMask, clamp(max(softFlame.r, max(softFlame.g, softFlame.b)) * 0.45, 0.0, 0.72));
    }
  }
  {
    float q = suv.x * 0.90 - suv.y * 0.64;
    float al = suv.x * 0.64 + suv.y * 0.90;
    float band = sin(q * 16.0 + uTime * 0.08) + 0.55 * sin(q * 37.0 - uTime * 0.11) + 0.30 * sin(q * 71.0 + uTime * 0.14);
    float ray = smoothstep(0.55, 1.75, band) * smoothstep(1.12, 0.08, al) * smoothstep(0.92, 0.18, suv.x);
    hdr += vec3(0.75, 0.88, 0.86) * ray * 0.055 * (1.0 + clamp(plumeDye.a * 0.45, 0.0, 0.75));
  }

  // Heart vertical crimson-gold beacon pillar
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

  // Depth-sorted Upright 2.5D Characters, Heart & 6 Perimeter Braziers
  float plCover = 0.0;
  vec3 heroFigure = vec3(0.0);
  {
    float bestY = hitVoxel ? terrainDepthY : -1e6;
    int bestTie = -1;
    vec4 bestCol = vec4(0.0);
    float bestEm = 0.0;
    bool bestIsHero = false;

    for (int i = 0; i < 24; ++i) {
      if (i >= uCharCount) break;
      vec2 ep = uCharPos[i].xy;
      if (ep.y < bestY || (ep.y == bestY && i < bestTie)) continue;
      int kind = int(uCharMeta[i].z + 0.5);
      int flg  = int(uCharMeta[i].w + 0.5);

      vec3 nrm; float emM; float mTag;
      vec4 spr = evalAtlasCharacter(suv, ep, uCharPos[i].zw, uCharMeta[i].y, kind, flg, nrm, emM, mTag);
      if (spr.a > 0.32) {
        vec2 footUvL = clamp(ep / vec2(kArenaW, kArenaH), vec2(0.002), vec2(0.998));
        vec4 footStatic = texture(uLightTex, footUvL);
        vec2 domD;
        vec3 footDyn = evalDynamicLights(ep, domD);
        float sprOutEm = 0.0;
        vec3 lit = shadeAtlasEntity(spr, nrm, emM, mTag, kind == 0, false, (kind == 0 && (flg & 2) != 0),
                                    footDyn, domD, footStatic, flickA, flickB, sprOutEm);
        bestY = ep.y; bestTie = i; bestCol = vec4(lit, spr.a); bestEm = sprOutEm; bestIsHero = (kind == 0);
      }
    }

    if (uHasHeart != 0 && uHeartPos.y >= bestY) {
      vec3 nrm; float emM; float mTag;
      vec4 spr = evalAtlasCharacter(suv, uHeartPos, vec2(1.0, 0.0), 0.0, 5, 0, nrm, emM, mTag);
      if (spr.a > 0.32) {
        vec2 domD;
        float sprOutEm = 0.0;
        vec3 lit = shadeAtlasEntity(spr, nrm, emM, mTag, false, true, false, vec3(0.0), domD, vec4(1.0), flickA, flickB, sprOutEm);
        bestY = uHeartPos.y; bestTie = 100; bestCol = vec4(lit, spr.a); bestEm = sprOutEm; bestIsHero = false;
      }
    }

    for (int bi = 0; bi < 6; ++bi) {
      vec2 bp = kBrazierPos[bi];
      if (bp.y < bestY) continue;
      float bEm = 0.0;
      vec4 br = evalBrazier25D(suv, bp, bi, bEm);
      if (br.a > 0.35) {
        bestY = bp.y; bestTie = 200 + bi; bestCol = br; bestEm = bEm; bestIsHero = false;
      }
    }

    if (bestCol.a > 0.32) {
      hdr = mix(hdr, bestCol.rgb, bestCol.a);
      bloomMask = mix(bloomMask, bestEm, bestCol.a);
      if (bestIsHero) {
        plCover = bestCol.a;
        heroFigure = bestCol.rgb;
      }
    }
  }

  // Silky Additive HDR Kinetic Impact Shock-Ring (Stage 1) & Smooth Fiery Detonation (Stage 3)!
  for (int i = 0; i < 24; ++i) {
    if (i >= uCharCount) break;
    int kind = int(uCharMeta[i].z + 0.5);
    int flg  = int(uCharMeta[i].w + 0.5);
    if (kind != 1 || (flg & 512) == 0) continue;
    float deathT = float((flg >> 10) & 255) / 255.0;
    float seedF  = float((flg >> 2) & 63);
    float dInvD;
    vec2 tUv = projectArenaToScreenUv(uCharPos[i].xy, 16.5, dInvD);
    vec2 dT = vec2((suv.x - tUv.x) * kArenaW / (kCamScaleX * dInvD),
                   (suv.y - tUv.y) * kArenaH / (kCamLiftZ  * dInvD));
    float rSq = dot(dT, dT);
    if (rSq > 34.0 * 34.0) continue;
    float rD = sqrt(rSq);

    if (deathT < 0.38) {
      float p1 = deathT / 0.38;
      float ringR = mix(3.5, 22.0, sqrt(p1));
      float ring = smoothstep(3.0, 0.0, abs(rD - ringR)) * (1.0 - p1);
      float core = exp(-rSq / 52.0) * (1.0 - p1);
      vec3 impC = mix(vec3(2.4, 0.92, 0.16), vec3(3.2, 2.75, 1.75), core);
      hdr += impC * (ring * 1.15 + core * 1.25);
      bloomMask = max(bloomMask, clamp(ring + core, 0.0, 1.0));
    }

    if (deathT > 0.50) {
      float p3 = clamp((deathT - 0.50) / 0.50, 0.0, 1.0);
      float ang = atan(dT.y, dT.x);
      float wob = 0.80 + 0.22 * sin(ang * 4.0 + seedF) + 0.14 * cos(ang * 6.0 - seedF * 1.7);
      float blastR = mix(5.0, 29.0, pow(p3, 0.62)) * wob;
      float normR = rD / max(blastR, 1.0);
      if (normR < 1.15) {
        float env = sin(p3 * 3.14159265);
        float coreF = exp(-(normR * normR) * 2.8) * env;
        float shock = smoothstep(0.28, 0.0, abs(normR - 0.84)) * (1.0 - p3);
        float smoke = smoothstep(1.12, 0.35, normR) * smoothstep(0.25, 0.85, p3) * (1.0 - p3) * 0.42;
        hdr = mix(hdr, vec3(0.05, 0.04, 0.045), smoke);
        float temp = clamp((1.0 - normR * 0.85) * (1.15 - p3 * 0.55), 0.0, 1.0);
        vec3 fCol = fireColour(temp) * (1.45 + 0.75 * coreF);
        hdr += fCol * (coreF * 1.15 + shock * 0.95);
        bloomMask = max(bloomMask, clamp((coreF + shock) * 0.95, 0.0, 1.0));
      }
    }
  }

  // Revive Shield Dome
  if (uPlayerAlive != 0 && uPlayerInvuln > 0.18) {
    float pInvD;
    vec2 pCenterUv = projectArenaToScreenUv(uPlayerPos, 17.0, pInvD);
    vec2 dP = vec2((suv.x - pCenterUv.x) * kArenaW / (kCamScaleX * pInvD),
                   (suv.y - pCenterUv.y) * kArenaH / (kCamLiftZ  * pInvD));
    float rPSq = dot(dP, dP);
    if (rPSq < 28.0 * 28.0) {
      float rP = sqrt(rPSq);
      float blink = (uPlayerInvuln < 0.85) ? (0.45 + 0.55 * step(0.0, sin(uTime * 32.0))) : 1.0;
      float rim = smoothstep(2.6, 0.0, abs(rP - 23.0));
      float dome = smoothstep(23.5, 5.0, rP) * 0.14;
      vec3 shCol = mix(vec3(0.28, 1.45, 2.20), vec3(2.1, 1.75, 0.36), 0.5 + 0.5 * sin(uTime * 9.0 + atan(dP.y, dP.x) * 3.0));
      hdr += shCol * (rim * 1.10 + dome) * blink;
      bloomMask = max(bloomMask, rim * blink);
    }
  }

  // Elevated 2.5D LoL-Style F Flash Starburst Flare
  if (uLolFlashAlpha > 0.04) {
    float a = uLolFlashAlpha;
    float snap = pow(a, 0.75);
    for (int k = 0; k < 2; ++k) {
      vec2 fp = (k == 0) ? uLolFlashOriginPos : uLolFlashDestPos;
      float fInvD;
      vec2 fUv = projectArenaToScreenUv(fp, 16.0, fInvD);
      vec2 dF = vec2((suv.x - fUv.x) * kArenaW / (kCamScaleX * fInvD),
                     (suv.y - fUv.y) * kArenaH / (kCamLiftZ  * fInvD));
      float rSq = dot(dF, dF);
      if (rSq < 46.0 * 46.0) {
        float rF = sqrt(rSq);
        float win = smoothstep(46.0, 18.0, rF);
        float armH = exp(-abs(dF.y) * 0.62) * exp(-abs(dF.x) * 0.082);
        float armV = exp(-abs(dF.x) * 0.62) * exp(-abs(dF.y) * 0.068);
        vec2 dRot = vec2(dF.x + dF.y, dF.x - dF.y) * 0.7071;
        float armD = (exp(-abs(dRot.y) * 0.78) * exp(-abs(dRot.x) * 0.15)
                    + exp(-abs(dRot.x) * 0.78) * exp(-abs(dRot.y) * 0.15)) * 0.55;
        float core = exp(-rSq / (k == 1 ? 80.0 : 52.0));
        float ring = smoothstep(2.4, 0.0, abs(rF - mix(34.0, 6.0, a))) * 0.85;
        float flare = ((armH + armV + armD + core * 1.45) * win + ring) * snap * (k == 1 ? 1.15 : 0.90);
        vec3 flashCol = mix(vec3(2.45, 1.92, 0.28), vec3(3.10, 3.00, 2.35), clamp(core + (armH + armV) * 0.45, 0.0, 1.0));
        hdr += flashCol * flare * 0.85;
        bloomMask = max(bloomMask, clamp(flare * 0.75, 0.0, 1.0));
      }
    }
  }

  // Elevated 2.5D Q Fireballs
  for (int pi = 0; pi < 24; ++pi) {
    if (pi >= uProjCount) break;
    vec2 pp = uProjPos[pi].xy;
    vec2 pf = uProjPos[pi].zw;
    float pRad = uProjMeta[pi].x;
    float pInvD;
    vec2 projUv = projectArenaToScreenUv(pp, 15.0, pInvD);
    vec2 dPx = vec2((suv.x - projUv.x) * kArenaW / (kCamScaleX * pInvD),
                    (suv.y - projUv.y) * kArenaH / (kCamLiftZ  * pInvD));
    vec2 f = normalize(vec2(pf.x, pf.y * 0.72) + vec2(1e-5, 0.0));
    vec2 r = vec2(-f.y, f.x);
    vec2 lp = vec2(dot(dPx, f), dot(dPx, r));
    float stretch = (lp.x < 0.0) ? 0.42 : 1.05;
    float d = length(vec2(lp.x * stretch, lp.y));
    if (d < pRad * 2.4) {
      float outer = exp(-(d * d) / (pRad * pRad * 1.05));
      float mid   = smoothstep(pRad * 1.20, pRad * 0.25, d);
      float core  = smoothstep(pRad * 0.65, 0.0, d);
      hdr += vec3(1.5, 0.32, 0.03) * outer * 1.30;
      hdr = mix(hdr, vec3(2.4, 1.08, 0.18), mid * 0.88);
      hdr = mix(hdr, vec3(3.1, 2.65, 1.55), core);
      bloomMask = max(bloomMask, clamp(outer + mid, 0.0, 1.0));
    }
  }

  if (plCover > 0.35) {
    hdr = mix(hdr, heroFigure, 0.72 * plCover);
  }

  outHdr = vec4(max(hdr, vec3(0.0)) * uHdrEncodeScale, clamp(bloomMask, 0.0, 1.0));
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
  float mask = smoothstep(1.05, 0.35, max(p.x, p.y));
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
