// Shared GPU data structures, bindings, 2.5D perspective camera, cell packing, PCG hashes, and SDF helpers
// Strictly matched with src/sim/gpu_types.hpp

const uint MAT_GRASS       = 0u;
const uint MAT_DIRT        = 1u;
const uint MAT_ROCK        = 2u;
const uint MAT_WATER       = 3u;
const uint MAT_FIRE        = 4u;
const uint MAT_EMBER       = 5u;
const uint MAT_ASH         = 6u;
const uint MAT_SCORCH      = 7u;
const uint MAT_ARMOR_SHARD = 8u;
const uint MAT_SKULL       = 9u;
const uint MAT_BUSH        = 10u;
const uint MAT_CLIFF       = 11u;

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
    uint kind;   // 0=player, 1=npc, 2=Q, 3=W, 4=rock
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
