// Shared GPU data structures, bindings, 2.5D perspective camera, cell packing, PCG hashes, and SDF helpers
// Strictly matched with src/sim/gpu_types.hpp

const uint MAT_GRASS       = 0u;
const uint MAT_DIRT        = 1u;
const uint MAT_STONE_TILE  = 2u; // Ancient sanctuary & trail flagstones (replaces unused MAT_ROCK)
const uint MAT_WATER       = 3u; // Connected waterfall stream & twin shallow woodland pools
const uint MAT_FIRE        = 4u;
const uint MAT_EMBER       = 5u;
const uint MAT_ASH         = 6u;
const uint MAT_SCORCH      = 7u;
const uint MAT_ARMOR_SHARD = 8u;
const uint MAT_SKULL       = 9u;
const uint MAT_BUSH        = 10u;
const uint MAT_CLIFF       = 11u; // Localized waterfall rocky outcrop in upper-left margin
const uint MAT_RUNE        = 12u; // Carved arcane runes on the central sanctuary ring
const uint MAT_MOSS        = 13u; // Lush emerald moss in stone seams & waterfall rocks
const uint MAT_SHORE       = 14u; // Wet river pebbles & shoreline mud (anchored)
const uint MAT_AMBER       = 15u; // Glittering amber crystal shards from shattered monoliths

const uint EV_FOOTSTEP         = 0u;
const uint EV_FIREBALL_TRAIL   = 1u;
const uint EV_VOLLEY_TRAIL     = 2u;
const uint EV_FIREBALL_EXPLODE = 3u;
const uint EV_VOLLEY_HIT       = 4u;
const uint EV_NPC_DEATH        = 5u;
const uint EV_FLASH_ORIGIN     = 6u;
const uint EV_FLASH_DEST       = 7u;
const uint EV_ROCK_HIT         = 8u;
const uint EV_PLAYER_HIT       = 9u;
const uint EV_CHAOS_EXPLOSION  = 10u;
const uint EV_ROCK_DESTROY     = 11u;
const uint EV_ROCK_SPAWN       = 12u;
const uint EV_HEART_SPAWN      = 13u;
const uint EV_HEART_PICKUP     = 14u;
const uint EV_REVIVE_EXPLOSION = 15u;
const uint EV_RICOCHET_TRAIL   = 16u;
const uint EV_LOL_FLASH        = 17u;
const uint EV_WATER_EVAPORATE  = 18u;
const uint EV_RAIN_FALL        = 19u;
const uint EV_SHORT_CIRCUIT    = 20u;
const uint EV_WATER_TRAIL      = 21u;
const uint EV_PICKUP_TREASURE  = 22u;
const uint EV_PICKUP_ATTACK    = 23u;
const uint EV_PICKUP_CONTROL   = 24u;
const uint EV_PICKUP_TEMPO     = 25u;
const uint EV_BOSS_SPAWN       = 26u;
const uint EV_BOSS_IMPACT      = 27u;
const uint EV_CASTIGO_SMITE    = 28u;
const uint EV_BOSS_DEATH       = 29u;
const uint EV_BOSS_SAFE_REVIVE = 30u;

// --- Exact 2.5D Perspective Camera Constants (1:1 with VulkanEngine::screenToArena) ---
const float kCamD0     = 1.24;
const float kCamD1     = 0.78;
const float kCamTopY   = 0.11;
const float kCamBotY   = 0.94;
const float kCamScaleX = 1.00;
const float kCamLiftZ  = 0.92;

struct GpuEmitter {
    vec2 prevPos;
    vec2 pos;
    vec2 dir;
    float radius;
    float strength;
    uint kind;
    uint pad0;
    uint pad1;
    uint pad2;
};

struct GpuEntity {
    vec2 pos;
    vec2 facing; // For rocks (kind==4): x = hpFraction, y = hitFlash
    float radius;
    float animPhase;
    uint kind;   // 0=player, 1=npc, 2=Q, 3=W, 4=rock, 5=heart, 6=rain_zone, 7=lightning_arc, 8=pickup_orb, 9=pickup_burst, 10=boss, 11=boss_proj, 12=boss_hazard
    uint flags;  // For rocks: stable rock ID seed
};

struct GpuHitbox {
    vec2 center;
    float radius;
    uint category;
};

struct GpuParticle {
    vec2 pos;
    vec2 vel;
    float z;
    float vz;
    float life;
    float maxLife;
    vec4 color; // rgb + deposit material id in a
};

layout(std140, set = 0, binding = 0) uniform SimParamsUbo {
    uint simWidth;
    uint simHeight;
    uint fluidWidth;
    uint fluidHeight;

    float arenaWidth;
    float arenaHeight;
    float dt;
    float time;

    uint frameIndex;
    uint emitterCount;
    uint entityCount;
    uint hitboxCount;

    uint particleCount;
    uint showHitboxes;
    uint showFluidDebug;
    uint playerAlive;

    float vorticityStrength;
    float fluidDissipation;
    float dyeDissipation;
    float fireSpreadRate;

    float bloomIntensity;
    float ambientLight;
    float screenShakeX;
    float screenShakeY;

    vec2 playerPos;
    vec2 cursorPos;

    vec2 moveMarkerPos;
    float moveMarkerAlpha;
    float eRange;

    vec2 flashGhostPos;
    float flashGhostAlpha;
    float playerInvuln;

    vec2 chaosRingPos;
    float chaosRingAlpha;
    float chaosBlastRadius;

    vec2 revivePos;
    float reviveAlpha;
    uint playerAwakened;

    vec2 heartGrabPos;
    float heartGrabAlpha;
    float heartGrabPad;

    vec2 lolFlashOriginPos;
    vec2 lolFlashDestPos;

    float lolFlashAlpha;
    float fRange;
    uint gameMode; // 0 = Classic, 1 = ElectroCoop (High-Voltage Substation)
    uint bossActive;

    vec2 bossPos;
    float bossExecuteReady;
    float castigoRange;

    vec2 castigoBeamPos;
    float castigoBeamAlpha;
    float castigoDenyAlpha;

    uint playerBossBlink;
    float bossHpFrac;
    float bossPad0;
    float bossPad1;

    vec2 qMuzzlePos;
    vec2 qMuzzleDir;

    float qMuzzleAlpha;
    float qStreakNorm;
    uint qOverdrive;
    float qVisualPad;
} uParams;

layout(std430, set = 0, binding = 1) readonly buffer EmitterBuf  { GpuEmitter  emitters[];  };
layout(std430, set = 0, binding = 2) readonly buffer EntityBuf   { GpuEntity   entities[];  };
layout(std430, set = 0, binding = 3) readonly buffer HitboxBuf   { GpuHitbox   hitboxes[];  };
layout(std430, set = 0, binding = 4) buffer          ParticleBuf { GpuParticle particles[]; };

layout(set = 0, binding = 5,  r32ui)   uniform uimage2D  uSand0;
layout(set = 0, binding = 6,  r32ui)   uniform uimage2D  uSand1;
layout(set = 0, binding = 7,  r32ui)   uniform uimage2D  uParticleOverlay;
layout(set = 0, binding = 8,  rg16f)   uniform image2D   uVel0;
layout(set = 0, binding = 9,  rg16f)   uniform image2D   uVel1;
layout(set = 0, binding = 10)          uniform sampler2D sVel0;
layout(set = 0, binding = 11)          uniform sampler2D sVel1;
layout(set = 0, binding = 12, rgba16f) uniform image2D   uDye0;
layout(set = 0, binding = 13, rgba16f) uniform image2D   uDye1;
layout(set = 0, binding = 14)          uniform sampler2D sDye0;
layout(set = 0, binding = 15)          uniform sampler2D sDye1;
layout(set = 0, binding = 16, r32f)    uniform image2D   uDivCurl;
layout(set = 0, binding = 17, r32f)    uniform image2D   uPress0;
layout(set = 0, binding = 18, r32f)    uniform image2D   uPress1;
layout(set = 0, binding = 19, rgba16f) uniform image2D   uObstacleSdf;
layout(set = 0, binding = 20, rgba16f) uniform image2D   uHdr;
layout(set = 0, binding = 21)          uniform sampler2D sHdr;
layout(set = 0, binding = 22, rgba16f) uniform image2D   uBloomA;
layout(set = 0, binding = 23)          uniform sampler2D sBloomA;
layout(set = 0, binding = 24, rgba8)   uniform image2D   uOutput;
layout(set = 0, binding = 25, rgba16f) uniform image2D   uJfaScratch;
layout(set = 0, binding = 26)          uniform sampler2D sLight;
layout(set = 0, binding = 27, r32ui)   uniform uimage2D  uGroundBase;
layout(set = 0, binding = 28, rgba8)   uniform image2D   uSpriteAlbedo;
layout(set = 0, binding = 29)          uniform sampler2D sSpriteAlbedo;
layout(set = 0, binding = 30, rgba8)   uniform image2D   uSpriteNormal;
layout(set = 0, binding = 31)          uniform sampler2D sSpriteNormal;

layout(push_constant) uniform PushData {
    uint passIndex;
    uint srcParity;
    uint aux0;
    uint aux1;
} pc;

// --- 32-bit Packed Cell Encoding ---
uint packCell(uint matId, uint heat, uint shade, uint aux, uint flags) {
    return (matId & 63u)
         | ((heat  & 255u) << 6u)
         | ((shade & 255u) << 14u)
         | ((aux   & 255u) << 22u)
         | ((flags & 3u)   << 30u);
}

uint cellMat(uint c)   { return c & 63u; }
uint cellHeat(uint c)  { return (c >> 6u) & 255u; }
uint cellShade(uint c) { return (c >> 14u) & 255u; }
uint cellAux(uint c)   { return (c >> 22u) & 255u; }
uint cellFlags(uint c) { return (c >> 30u) & 3u; }

// --- Fast Integer PCG Hash ---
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

// --- 2.5D Perspective Projection Helpers ---
vec2 projectArenaToScreenUv(vec2 arenaPos, float z, out float invDepth) {
    float u = arenaPos.x / uParams.arenaWidth;
    float v = arenaPos.y / uParams.arenaHeight;
    float d = mix(kCamD0, kCamD1, clamp(v, -0.35, 1.35));
    invDepth = 1.0 / max(d, 0.25);
    float sx = 0.5 + (u - 0.5) * (kCamScaleX * invDepth);
    float tNorm = (v * kCamD1) * invDepth;
    float sy = mix(kCamTopY, kCamBotY, tNorm) - (z / uParams.arenaHeight) * (kCamLiftZ * invDepth);
    return vec2(sx, sy);
}

vec2 unprojectScreenToArena(vec2 suv, out float invDepth) {
    float tNorm = (suv.y - kCamTopY) / (kCamBotY - kCamTopY);
    float denom = max(0.08, kCamD1 + tNorm * (kCamD0 - kCamD1));
    float v = (tNorm * kCamD0) / denom;
    float d = mix(kCamD0, kCamD1, v);
    invDepth = 1.0 / max(d, 0.25);
    float u = 0.5 + (suv.x - 0.5) * (d / kCamScaleX);
    return vec2(u * uParams.arenaWidth, v * uParams.arenaHeight);
}

// Coordinate conversions (flat ground sim buffers)
vec2 simToArena(vec2 simPos) {
    return simPos * vec2(uParams.arenaWidth / float(uParams.simWidth),
                         uParams.arenaHeight / float(uParams.simHeight));
}

vec2 arenaToSim(vec2 arenaPos) {
    return arenaPos * vec2(float(uParams.simWidth) / uParams.arenaWidth,
                           float(uParams.simHeight) / uParams.arenaHeight);
}

vec2 fluidToArena(vec2 fPos) {
    return fPos * vec2(uParams.arenaWidth / float(uParams.fluidWidth),
                       uParams.arenaHeight / float(uParams.fluidHeight));
}

vec2 arenaToFluid(vec2 arenaPos) {
    return arenaPos * vec2(float(uParams.fluidWidth) / uParams.arenaWidth,
                           float(uParams.fluidHeight) / uParams.arenaHeight);
}

// ============================================================================
// Option 3 Shared World Layout: Open 360-Degree Twilight-Emerald Waterfall Glade
// ============================================================================
const vec2 kSanctuaryCenter = vec2(480.0, 270.0);
const vec2 kToKeyLight      = vec2(-0.780869, -0.624695); // Upper-left twilight sun/moon shafts

// Localized mossy waterfall outcrop (upper-left outer edge ONLY — leaves 360° wide open!)
const vec2 kWaterfallOrigin = vec2(215.0, 42.0);
const vec2 kWaterfallDrop   = vec2(236.0, 56.0);

// 6 Open Perimeter Braziers (strictly outside walkable margin AND 100% inside the 2.5D trapezoid!)
// Group A (even indices 0,2,4) -> sLight.g, Group B (odd indices 1,3,5) -> sLight.b
const vec2 kBrazierPos[6] = vec2[6](
    vec2( 38.0, 162.0), // 0 (A): West-North glade edge
    vec2(362.0,  26.0), // 1 (B): North edge beside waterfall stream
    vec2(922.0, 162.0), // 2 (A): East-North glade edge
    vec2(836.0, 496.0), // 3 (B): South-East glade edge near lower pool
    vec2(126.0, 496.0), // 4 (A): South-West glade edge
    vec2(586.0, 504.0)  // 5 (B): South edge flanking southern path
);

// 10 Corner / Outer Woodland Trees ONLY (including wide upper-outer flank trees visible at d=1.24,
// leaving huge >= 220u open entryways on N, S, E, W for 360° enemy spawns!)
const vec2 kGladeTreePos[10] = vec2[10](
    vec2(-46.0,  42.0), // Far NW outer forest
    vec2( 22.0,  16.0), // NW corner
    vec2( 96.0, -14.0), // NNW outer woods
    vec2(864.0, -14.0), // NNE outer woods
    vec2(938.0,  16.0), // NE corner
    vec2(1006.0, 42.0), // Far NE outer forest
    vec2(898.0, 514.0), // SE corner
    vec2(768.0, 540.0), // SSE outer woods
    vec2(192.0, 540.0), // SSW outer woods
    vec2( 62.0, 514.0)  // SW corner
);

// 2 Mossy Fallen Ruin Columns tucked on the outer perimeter (outside walkable margin)
const vec2 kFallenColPos[2] = vec2[2](
    vec2(902.0, 296.0), // East outer margin
    vec2(268.0, 508.0)  // South-West outer margin
);
const vec2 kFallenColDir[2] = vec2[2](
    vec2(0.28, 0.96),
    vec2(0.95, 0.31)
);

// Smooth signed distance (< 0 inside water) for the continuous waterfall -> pool -> stream -> pool!
float evalWaterSdf(vec2 a) {
    // 1. Upper turquoise pool right beneath the waterfall
    vec2 pTop = (a - vec2(268.0, 96.0)) / vec2(62.0, 30.0);
    float dTop = (length(pTop) - 1.0) * 32.0;

    // 2. Winding shallow walkable stream curving gracefully around the NE edge of the sanctuary plaza
    float dS0 = sdSegment(a, vec2(298.0, 102.0), vec2(430.0, 120.0)) - 13.0;
    float dS1 = sdSegment(a, vec2(430.0, 120.0), vec2(576.0, 152.0)) - 12.0;
    float dS2 = sdSegment(a, vec2(576.0, 152.0), vec2(648.0, 242.0)) - 11.5;
    float dS3 = sdSegment(a, vec2(648.0, 242.0), vec2(636.0, 344.0)) - 12.0;
    float dS4 = sdSegment(a, vec2(636.0, 344.0), vec2(666.0, 376.0)) - 13.5;

    // 3. Lower-right reflective stone-bedded pool
    vec2 pBot = (a - vec2(692.0, 404.0)) / vec2(74.0, 36.0);
    float dBot = (length(pBot) - 1.0) * 38.0;

    float d = min(dTop, dBot);
    d = min(d, min(min(dS0, dS1), min(dS2, min(dS3, dS4))));

    // Organic rocky shoreline undulation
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

    // Organic curved lip around y = 36 (no straight cut, wide unobstructed plunge!)
    float lipY = 36.0 + sin((vp.x - 246.0) * 0.18) * 2.5 + (nFine - 0.5) * 3.0;
    float dropT = clamp((vp.y - lipY) / 31.0, 0.0, 1.0);
    float chuteHalfW = (vp.y < lipY)
        ? (14.5 + sin(vp.y * 0.055) * 1.5 + (nFine - 0.5) * 2.4)
        : (mix(14.8, 19.8, dropT) + (nFine - 0.5) * 2.6);
    float chuteDist = abs(vp.x - streamCenterX) / max(chuteHalfW, 6.0);

    // 1. Cascading waterfall curtain always flows unobstructed straight into the turquoise plunge pool!
    if (vp.y >= lipY && vp.y <= lipY + 31.5 && chuteDist < 1.0) {
        float fallH = mix(26.0, 2.2, pow(dropT, 1.45)) + (1.0 - chuteDist * chuteDist) * 1.6;
        isFallsFace = 1.0;
        return floor(max(2.2, fallH) / 2.2) * 2.2;
    }

    // 2. Sculpted front mossy rocky promontory framing the left & right flanks of the waterfall
    vec2 d = vp - vec2(230.0, 22.0);
    vec2 ell = vec2(d.x / 78.0, d.y / 44.0);
    float frontMask = 1.0 - (length(ell) + (nBroad - 0.5) * 0.28 + (nRock - 0.5) * 0.22);

    // 3. Organic northern mossy gorge banks meandering continuously off the top of the frame
    float bankDist = abs(vp.x - streamCenterX);
    float bankHalfW = mix(56.0, 44.0, northT) + (nBroad - 0.5) * 28.0 + (nRock - 0.5) * 12.0;
    float ridgeMask = (vp.y < 48.0) ? ((1.0 - bankDist / max(bankHalfW, 18.0)) * smoothstep(50.0, 22.0, vp.y)) : 0.0;

    float mask = max(frontMask, ridgeMask);
    if (mask <= 0.0) return 0.0;

    // 4. Elevated flowing upper river carved cleanly between the mossy gorge banks
    if (vp.y < lipY && chuteDist < 1.0) {
        float riverH = 26.0 + (1.0 - chuteDist * chuteDist) * 0.9;
        isFallsFace = 2.0;
        return floor(riverH / 2.2) * 2.2;
    }

    // Keep rock shoulders cleanly beside the curtain so they never clip in front of the plunge mouth
    if (vp.y > lipY + 20.0 && chuteDist < 1.25) {
        mask *= smoothstep(lipY + 28.0, lipY + 18.0, vp.y);
        if (mask <= 0.02) return 0.0;
    }

    // Stepped terraced mossy cliff profile (natural hillside taper instead of sheer vertical edge)
    float rawH = 5.5 + smoothstep(0.0, 0.56, mask) * 27.5 + nRock * 5.2;
    if (chuteDist >= 1.0 && chuteDist < 1.65) {
        rawH = max(rawH, 30.5 + nRock * 4.5);
    }
    return floor(max(2.2, rawH) / 2.2) * 2.2;
}

// ============================================================================
// Mode B (ElectroCoop) Special Scenario: High-Voltage Substation & Test Yard
// ============================================================================
// Stepped industrial High-Voltage Main Transformer Bank in the upper-left corner
// partType: 0.0 = concrete plinth / steel housing, 1.0 = ribbed cooling fins, 2.0 = glowing HV ceramic insulator
float evalSubstationBankH(vec2 vp, out float partType) {
    partType = 0.0;
    if (vp.x < 105.0 || vp.x > 322.0 || vp.y < -150.0 || vp.y > 76.0) return 0.0;

    // 1. Wide reinforced concrete substation foundation deck
    vec2 dpBase = abs(vp - vec2(220.0, 12.0)) - vec2(84.0, 48.0);
    if (dpBase.x > 0.0 || dpBase.y > 0.0) {
        // Northward high-voltage utility corridor extending cleanly off-screen north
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

    float h = 8.8; // Concrete plinth base
    // 2. Twin heavy steel transformer cores with radiator cooling fins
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

    // 3. Four tall glowing ceramic High-Voltage Insulator Bushings rising off the transformers!
    vec2 insPos[4] = vec2[4](
        vec2(174.0, 18.0), vec2(192.0, 18.0),
        vec2(248.0, 18.0), vec2(266.0, 18.0)
    );
    for (int i = 0; i < 4; ++i) {
        if (length(vp - insPos[i]) < 5.2) {
            partType = 2.0;
            return 37.4;
        }
    }

    return floor(h / 2.2) * 2.2;
}

// Recessed steel drainage & power-conduit trenches across the Mode B Substation Yard
float evalConduitTrenchSdf(vec2 a) {
    float d0 = sdSegment(a, vec2(220.0, 68.0), vec2(375.0, 145.0)) - 9.0;
    float d1 = sdSegment(a, vec2(585.0, 145.0), vec2(775.0, 145.0)) - 8.5;
    float d2 = sdSegment(a, vec2(775.0, 145.0), vec2(775.0, 395.0)) - 8.5;
    float d3 = sdSegment(a, vec2(185.0, 395.0), vec2(375.0, 395.0)) - 8.5;
    return min(min(d0, d1), min(d2, d3));
}

// Unified vulkan-sands testv.vert blackbody fire palette (linear HDR)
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

// Proposal C hue-preserving flame compression (deep crimson-orange vortices, never chalky yellow!)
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
