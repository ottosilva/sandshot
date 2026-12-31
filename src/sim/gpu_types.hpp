#pragma once

#include <cstdint>
#include <glm/vec2.hpp>
#include <glm/vec4.hpp>

namespace sandshot::sim {

// Material IDs matching shaders/common/types.glsl (6-bit packed in R32UI cell)
enum MaterialId : std::uint32_t {
    MAT_GRASS = 0,
    MAT_DIRT = 1,
    MAT_ROCK = 2,
    MAT_WATER = 3,
    MAT_FIRE = 4,
    MAT_EMBER = 5,
    MAT_ASH = 6,
    MAT_SCORCH = 7,
    MAT_ARMOR_SHARD = 8,
    MAT_SKULL = 9,
    MAT_BUSH = 10,
    MAT_CLIFF = 11,
};

struct alignas(16) GpuSimParams {
    std::uint32_t simWidth{1280};
    std::uint32_t simHeight{720};
    std::uint32_t fluidWidth{640};
    std::uint32_t fluidHeight{360};

    float arenaWidth{960.0f};
    float arenaHeight{540.0f};
    float dt{1.0f / 60.0f};
    float time{0.0f};

    std::uint32_t frameIndex{0};
    std::uint32_t emitterCount{0};
    std::uint32_t entityCount{0};
    std::uint32_t hitboxCount{0};

    std::uint32_t particleCount{131072};
    std::uint32_t showHitboxes{0};
    std::uint32_t showFluidDebug{0};
    std::uint32_t playerAlive{1};

    float vorticityStrength{22.0f};
    float fluidDissipation{0.988f};
    float dyeDissipation{0.962f};
    float fireSpreadRate{0.22f};

    float bloomIntensity{0.72f};
    float ambientLight{0.46f};
    float screenShakeX{0.0f};
    float screenShakeY{0.0f};

    glm::vec2 playerPos{480.0f, 270.0f};
    glm::vec2 cursorPos{480.0f, 270.0f};

    glm::vec2 moveMarkerPos{480.0f, 270.0f};
    float moveMarkerAlpha{0.0f};
    float eRange{180.0f};

    glm::vec2 flashGhostPos{480.0f, 270.0f};
    float flashGhostAlpha{0.0f};
    float playerInvuln{0.0f};

    glm::vec2 chaosRingPos{480.0f, 270.0f};
    float chaosRingAlpha{0.0f};
    float chaosBlastRadius{265.0f};

    glm::vec2 revivePos{480.0f, 270.0f};
    float reviveAlpha{0.0f};
    std::uint32_t playerAwakened{0};

    glm::vec2 heartGrabPos{480.0f, 270.0f};
    float heartGrabAlpha{0.0f};
    float heartGrabPad{0.0f};

    glm::vec2 lolFlashOriginPos{480.0f, 270.0f};
    glm::vec2 lolFlashDestPos{480.0f, 270.0f};

    float lolFlashAlpha{0.0f};
    float fRange{210.0f};
    std::uint32_t gameMode{0}; // 0 = Classic (Waterfall Glade), 1 = ElectroCoop (High-Voltage Substation)
    std::uint32_t bossActive{0};

    glm::vec2 bossPos{480.0f, 155.0f};
    float bossExecuteReady{0.0f};
    float castigoRange{235.0f};

    glm::vec2 castigoBeamPos{480.0f, 155.0f};
    float castigoBeamAlpha{0.0f};
    float castigoDenyAlpha{0.0f};

    std::uint32_t playerBossBlink{0};
    float bossHpFrac{0.0f};
    float bossPad0{0.0f};
    float bossPad1{0.0f};

    glm::vec2 qMuzzlePos{480.0f, 270.0f};
    glm::vec2 qMuzzleDir{1.0f, 0.0f};

    float qMuzzleAlpha{0.0f};
    float qStreakNorm{0.0f};
    std::uint32_t qOverdrive{0};
    float qVisualPad{0.0f};
};
static_assert(sizeof(GpuSimParams) % 16 == 0);

// Swept segment emitter (prevPos -> pos) prevents tunneling for fast Q/W projectiles
struct alignas(16) GpuEmitter {
    glm::vec2 prevPos{0.0f, 0.0f}; // arena coordinates
    glm::vec2 pos{0.0f, 0.0f};     // arena coordinates
    glm::vec2 dir{1.0f, 0.0f};
    float radius{12.0f};
    float strength{1.0f};
    std::uint32_t kind{0};         // VisualEventKind
    std::uint32_t pad0{0};
    std::uint32_t pad1{0};
    std::uint32_t pad2{0};
};
static_assert(sizeof(GpuEmitter) == 48);

struct alignas(16) GpuEntity {
    glm::vec2 pos{0.0f, 0.0f};
    glm::vec2 facing{1.0f, 0.0f};
    float radius{14.0f};
    float animPhase{0.0f};
    std::uint32_t kind{0}; // 0=player, 1=npc, 2=Q_proj, 3=W_proj, 4=rock, 5=heart, 6=rain_zone, 7=lightning_arc, 8=orb, 9=orb_burst, 10=boss, 11=boss_proj, 12=boss_hazard
    std::uint32_t flags{0};
};
static_assert(sizeof(GpuEntity) == 32);

struct alignas(16) GpuHitbox {
    glm::vec2 center{0.0f, 0.0f};
    float radius{0.0f};
    std::uint32_t category{0};
};
static_assert(sizeof(GpuHitbox) == 16);

struct alignas(16) GpuParticle {
    glm::vec2 pos{0.0f, 0.0f}; // simulation pixel coordinates
    glm::vec2 vel{0.0f, 0.0f};
    float z{0.0f};
    float vz{0.0f};
    float life{0.0f};
    float maxLife{1.0f};
    glm::vec4 color{1.0f, 0.5f, 0.1f, 0.0f}; // rgb + depositMatId in a
};
static_assert(sizeof(GpuParticle) == 48);

struct PushConstants {
    std::uint32_t passIndex{0};
    std::uint32_t srcParity{0};
    std::uint32_t aux0{0};
    std::uint32_t aux1{0};
};
static_assert(sizeof(PushConstants) == 16);

struct GpuPassTimings {
    float fluidInjectAdvectMs{0.0f};
    float fluidVorticityMs{0.0f};
    float fluidPressureMs{0.0f};
    float sandCaMs{0.0f};
    float particlesMs{0.0f};
    float compositeLightMs{0.0f};
    float bloomToneMapMs{0.0f};
    float imguiHudMs{0.0f};
    float totalGpuMs{0.0f};
};

struct SimQualityPreset {
    const char* name;
    const char* shortLabel;
    std::uint32_t simWidth;
    std::uint32_t simHeight;
    std::uint32_t fluidWidth;
    std::uint32_t fluidHeight;
    std::uint32_t particleCount;
    int pressureIters;
    int sandPasses;
};

inline constexpr int kQualityPresetCount = 5;
inline constexpr int kDefaultQualityPreset = 2; // 720p Medio

inline constexpr SimQualityPreset kQualityPresets[kQualityPresetCount] = {
    {"Muy Bajo 360p (PC modesta - 0.23M, 24k part.)",  "MUY BAJO",  640,  360,  256, 144,  24576,  8, 1},
    {"Bajo 540p (Rendimiento - 0.52M, 65k part.)",     "BAJO",      960,  540,  384, 216,  65536, 16, 1},
    {"Medio 720p (Estandar - 0.92M, 131k part.)",      "MEDIO",    1280,  720,  640, 360, 131072, 24, 2},
    {"Alto 1080p (2.07M celdas, 262k part.)",          "ALTO",     1920, 1080,  960, 540, 262144, 24, 2},
    {"Ultra 1440p (GPU Stress - 3.69M, 524k part.)",   "ULTRA",    2560, 1440, 1280, 720, 524288, 24, 2},
};

} // namespace sandshot::sim
