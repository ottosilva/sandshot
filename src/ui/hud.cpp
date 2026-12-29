#include "ui/hud.hpp"

#include <imgui.h>

#include <algorithm>
#include <cmath>
#include <cstdio>

namespace sandshot::ui {

namespace {

void drawFireballIcon(ImDrawList* dl, ImVec2 center, float size, bool ready) {
    const float r = size * 0.24f;
    const float a = ready ? 1.0f : 0.45f;
    const ImU32 outerCol = ImGui::GetColorU32(ImVec4(0.95f, 0.30f, 0.04f, a));
    const ImU32 midCol   = ImGui::GetColorU32(ImVec4(1.00f, 0.62f, 0.10f, a));
    const ImU32 coreCol  = ImGui::GetColorU32(ImVec4(1.00f, 0.96f, 0.72f, a));

    // Sweeping flame tail going left -> right (matching Q icon)
    ImVec2 tailPts[4] = {
        {center.x - size * 0.36f, center.y - size * 0.02f},
        {center.x + size * 0.06f, center.y - size * 0.20f},
        {center.x + size * 0.28f, center.y + size * 0.00f},
        {center.x + size * 0.04f, center.y + size * 0.20f},
    };
    dl->AddConvexPolyFilled(tailPts, 4, outerCol);
    dl->AddCircleFilled({center.x - size * 0.18f, center.y + size * 0.08f}, r * 0.48f, outerCol);
    dl->AddCircleFilled({center.x - size * 0.04f, center.y - size * 0.10f}, r * 0.52f, midCol);
    dl->AddCircleFilled({center.x + size * 0.12f, center.y}, r * 0.92f, outerCol);
    dl->AddCircleFilled({center.x + size * 0.14f, center.y}, r * 0.66f, midCol);
    dl->AddCircleFilled({center.x + size * 0.16f, center.y}, r * 0.36f, coreCol);
}

void drawVolleyIcon(ImDrawList* dl, ImVec2 center, float size, bool ready) {
    const float a = ready ? 1.0f : 0.45f;
    const ImU32 glowCol = ImGui::GetColorU32(ImVec4(1.00f, 0.48f, 0.08f, a));
    const ImU32 coreCol = ImGui::GetColorU32(ImVec4(1.00f, 0.92f, 0.50f, a));

    const ImVec2 origin{center.x - size * 0.26f, center.y};
    for (int i = -2; i <= 2; ++i) {
        const float ang = static_cast<float>(i) * 0.32f;
        const float len = size * (0.48f - 0.03f * std::abs(static_cast<float>(i)));
        const ImVec2 tip{origin.x + std::cos(ang) * len, origin.y + std::sin(ang) * len};
        const ImVec2 mid{origin.x + std::cos(ang) * (len * 0.55f), origin.y + std::sin(ang) * (len * 0.55f)};
        dl->AddLine(origin, tip, glowCol, 3.6f);
        dl->AddLine(mid, tip, coreCol, 2.0f);
        dl->AddCircleFilled(tip, 3.0f, coreCol);
    }
    dl->AddCircleFilled(origin, 4.5f, glowCol);
}

void drawFlashIcon(ImDrawList* dl, ImVec2 center, float size, bool ready) {
    const float a = ready ? 1.0f : 0.45f;
    const ImU32 burstCol = ImGui::GetColorU32(ImVec4(0.95f, 0.92f, 0.14f, a));
    const ImU32 hotCol   = ImGui::GetColorU32(ImVec4(1.00f, 1.00f, 0.78f, a));

    // Stylized golden starburst / teleport bolt (matching E Flash icon)
    constexpr int kSpikes = 10;
    ImVec2 pts[kSpikes * 2];
    for (int i = 0; i < kSpikes * 2; ++i) {
        const float ang = static_cast<float>(i) * (3.14159265f / static_cast<float>(kSpikes)) - 0.4f;
        const float rad = (i % 2 == 0) ? size * 0.36f : size * 0.15f;
        const float sx = (i % 2 == 0 && (i == 0 || i == 10)) ? 1.15f : 0.95f;
        pts[i] = {center.x + std::cos(ang) * rad * sx, center.y + std::sin(ang) * rad};
    }
    for (int i = 0; i < kSpikes * 2; ++i) {
        const ImVec2 p0 = pts[i];
        const ImVec2 p1 = pts[(i + 1) % (kSpikes * 2)];
        dl->AddTriangleFilled(center, p0, p1, burstCol);
    }
    dl->AddCircleFilled(center, size * 0.14f, hotCol);
}

void drawSkillSlot(
    ImDrawList* dl,
    ImVec2 topLeft,
    float boxSize,
    const char* keyLabel,
    float cooldownLeft,
    float cooldownMax,
    int iconKind
) {
    const ImVec2 botRight{topLeft.x + boxSize, topLeft.y + boxSize};
    const ImVec2 center{topLeft.x + boxSize * 0.5f, topLeft.y + boxSize * 0.5f};
    const bool ready = cooldownLeft <= 0.001f;

    // Subtle dark drop shadow + deep LoL-style navy frame
    dl->AddRectFilled({topLeft.x + 2, topLeft.y + 3}, {botRight.x + 2, botRight.y + 3},
                      IM_COL32(0, 0, 0, 150), 3.0f);
    dl->AddRectFilled(topLeft, botRight, IM_COL32(10, 26, 44, 235), 2.0f);

    if (iconKind == 0) drawFireballIcon(dl, center, boxSize, ready);
    else if (iconKind == 1) drawVolleyIcon(dl, center, boxSize, ready);
    else drawFlashIcon(dl, center, boxSize, ready);

    // Cooldown sweep overlay
    if (!ready && cooldownMax > 0.001f) {
        const float frac = std::clamp(cooldownLeft / cooldownMax, 0.0f, 1.0f);
        const float sweepH = boxSize * frac;
        dl->AddRectFilled(topLeft, {botRight.x, topLeft.y + sweepH}, IM_COL32(6, 10, 18, 178), 2.0f);

        char cdBuf[16];
        std::snprintf(cdBuf, sizeof(cdBuf), "%.1f", cooldownLeft);
        const ImVec2 txtSz = ImGui::CalcTextSize(cdBuf);
        const ImVec2 txtPos{center.x - txtSz.x * 0.5f, center.y - txtSz.y * 0.5f};
        dl->AddText({txtPos.x + 1, txtPos.y + 1}, IM_COL32(0, 0, 0, 230), cdBuf);
        dl->AddText(txtPos, IM_COL32(255, 240, 195, 255), cdBuf);
    }

    // Crisp golden border (bright when ready, muted steel when cooling down)
    const ImU32 borderCol = ready ? IM_COL32(236, 212, 76, 255) : IM_COL32(95, 108, 128, 220);
    dl->AddRect(topLeft, botRight, borderCol, 2.0f, 0, ready ? 2.2f : 1.5f);

    // Keycap pill at bottom-right corner
    const ImVec2 kbMin{botRight.x - 19.0f, botRight.y - 18.0f};
    dl->AddRectFilled(kbMin, {botRight.x - 2.0f, botRight.y - 2.0f}, IM_COL32(8, 12, 18, 220), 2.0f);
    dl->AddText({kbMin.x + 5.0f, kbMin.y + 1.0f},
                ready ? IM_COL32(255, 232, 120, 255) : IM_COL32(150, 160, 175, 220), keyLabel);
}

} // namespace

HudActions drawGameHudAndProfiler(
    game::ArenaWorld& world,
    const vk::VulkanEngine& engine,
    vk::SimTuning& tuning,
    HudState& state
) {
    HudActions actions{};
    const ImGuiIO& io = ImGui::GetIO();
    const ImVec2 disp = io.DisplaySize;
    ImDrawList* dl = ImGui::GetForegroundDrawList();
    const auto& p = world.player();
    const auto& cfg = world.config();

    // --- 1. Top-center Score Counter (LoL Dodge Game aesthetic) ---
    {
        char scoreBuf[32];
        std::snprintf(scoreBuf, sizeof(scoreBuf), "%u", world.score());
        const float fontScale = 2.8f;
        ImFont* font = ImGui::GetFont();
        const float fontSize = ImGui::GetFontSize() * fontScale;
        const ImVec2 sz = font->CalcTextSizeA(fontSize, FLT_MAX, 0.0f, scoreBuf);
        const ImVec2 pos{disp.x * 0.5f - sz.x * 0.5f, 16.0f};
        dl->AddText(font, fontSize, {pos.x + 2.0f, pos.y + 3.0f}, IM_COL32(0, 0, 0, 210), scoreBuf);
        dl->AddText(font, fontSize, pos, IM_COL32(248, 248, 244, 255), scoreBuf);

        if (world.bestScore() > 0) {
            char bestBuf[48];
            std::snprintf(bestBuf, sizeof(bestBuf), "BEST %u", world.bestScore());
            const ImVec2 bsz = ImGui::CalcTextSize(bestBuf);
            const ImVec2 bpos{disp.x * 0.5f - bsz.x * 0.5f, pos.y + sz.y + 2.0f};
            dl->AddText({bpos.x + 1, bpos.y + 1}, IM_COL32(0, 0, 0, 180), bestBuf);
            dl->AddText(bpos, IM_COL32(228, 202, 110, 215), bestBuf);
        }
    }

    // --- 2. Bottom-center 3-Skill Ability Bar (Q, W, E) ---
    {
        const float boxSize = std::clamp(disp.y * 0.088f, 54.0f, 76.0f);
        const float gap = 12.0f;
        const float totalW = boxSize * 3.0f + gap * 2.0f;
        const float startX = disp.x * 0.5f - totalW * 0.5f;
        const float y = disp.y - boxSize - 18.0f;

        drawSkillSlot(dl, {startX, y}, boxSize, "Q", p.qCooldownLeft, cfg.qCooldown, 0);
        drawSkillSlot(dl, {startX + boxSize + gap, y}, boxSize, "W", p.wCooldownLeft, cfg.wCooldown, 1);
        drawSkillSlot(dl, {startX + (boxSize + gap) * 2.0f, y}, boxSize, "E", p.eCooldownLeft, cfg.eCooldown, 2);
    }

    // --- 3. Subtle Controls + Live FPS Chip (non-intrusive corners) ---
    {
        const char* hint = "RMB Move  |  Q Fireball  |  W Volley  |  E Flash  |  H Hitboxes  |  C Chaos  |  F1 GPU Profiler";
        dl->AddText({15.0f, disp.y - 23.0f}, IM_COL32(0, 0, 0, 170), hint);
        dl->AddText({14.0f, disp.y - 24.0f}, IM_COL32(215, 224, 232, 165), hint);

        const auto& t = engine.gpuTimings();
        char perfChip[128];
        std::snprintf(perfChip, sizeof(perfChip), "%.0f FPS | GPU %.2f ms | %.2fM cells",
                      state.fpsSmoothed, t.totalGpuMs,
                      static_cast<double>(engine.simWidth()) * engine.simHeight() / 1e6);
        const ImVec2 psz = ImGui::CalcTextSize(perfChip);
        const ImVec2 ppos{disp.x - psz.x - 14.0f, 12.0f};
        dl->AddRectFilled({ppos.x - 8, ppos.y - 4}, {disp.x - 6, ppos.y + psz.y + 4}, IM_COL32(8, 12, 18, 155), 5.0f);
        dl->AddText(ppos, IM_COL32(150, 235, 195, 230), perfChip);
    }

    // --- 4. Game Over Overlay (Instant Replay) ---
    if (!world.isAlive()) {
        ImGui::SetNextWindowPos({disp.x * 0.5f, disp.y * 0.46f}, ImGuiCond_Always, {0.5f, 0.5f});
        ImGui::SetNextWindowBgAlpha(0.90f);
        ImGuiWindowFlags flags = ImGuiWindowFlags_NoDecoration | ImGuiWindowFlags_AlwaysAutoResize |
                                 ImGuiWindowFlags_NoMove | ImGuiWindowFlags_NoSavedSettings;
        if (ImGui::Begin("##GameOver", nullptr, flags)) {
            ImGui::PushStyleColor(ImGuiCol_Text, ImVec4(1.0f, 0.36f, 0.24f, 1.0f));
            ImGui::SetWindowFontScale(1.8f);
            ImGui::Text("DEFEATED");
            ImGui::SetWindowFontScale(1.0f);
            ImGui::PopStyleColor();

            ImGui::Separator();
            ImGui::Spacing();
            ImGui::Text("Score:      %u", world.score());
            ImGui::Text("Best Score: %u", world.bestScore());
            ImGui::Text("Survived:   %.1f s", world.survivalTime());
            ImGui::Spacing();

            if (ImGui::Button("Play Again  [SPACE / R]", ImVec2(240, 38))) {
                actions.requestRestart = true;
            }
        }
        ImGui::End();
    }

    // --- 5. Collapsible GPU Profiler & Tuning Drawer (F1 / Tab) ---
    if (state.showProfilerPanel) {
        ImGui::SetNextWindowPos({14.0f, 14.0f}, ImGuiCond_FirstUseEver);
        ImGui::SetNextWindowSize({355.0f, 0.0f}, ImGuiCond_FirstUseEver);
        if (ImGui::Begin("Sandshot — Vulkan GPU Profiler [F1]", &state.showProfilerPanel)) {
            const auto& t = engine.gpuTimings();
            ImGui::TextColored(ImVec4(0.45f, 0.92f, 0.72f, 1.0f), "%s", engine.gpuName().c_str());
            ImGui::Text("FPS: %.1f (%.2f ms CPU) | GPU: %.2f ms", state.fpsSmoothed, state.frameMsSmoothed, t.totalGpuMs);
            ImGui::Text("Grid: %ux%u (%.2fM cells) | Fluid: %ux%u",
                        engine.simWidth(), engine.simHeight(),
                        static_cast<double>(engine.simWidth()) * engine.simHeight() / 1e6,
                        engine.fluidWidth(), engine.fluidHeight());
            ImGui::Text("NPCs: %zu | Projectiles: %zu | ValErr: %u",
                        world.npcs().size(), world.projectiles().size(), engine.validationErrors());

            ImGui::SeparatorText("Vulkan Timestamp Queries (ms)");
            auto passBar = [&](const char* label, float ms) {
                char ov[32];
                std::snprintf(ov, sizeof(ov), "%.3f ms", ms);
                const float frac = std::clamp(ms / 8.0f, 0.0f, 1.0f);
                ImGui::ProgressBar(frac, ImVec2(145.0f, 0.0f), ov);
                ImGui::SameLine();
                ImGui::TextUnformatted(label);
            };
            passBar("Fluid Inject+Advect", t.fluidInjectAdvectMs);
            passBar("Fluid Vorticity",     t.fluidVorticityMs);
            passBar("Fluid Pressure",      t.fluidPressureMs);
            passBar("Sand CA (Margolus)",  t.sandCaMs);
            passBar("2.5D Particles",      t.particlesMs);
            passBar("Composite + SDF Lit", t.compositeLightMs);
            passBar("HDR Bloom + ACES",    t.bloomToneMapMs);
            passBar("ImGui HUD",           t.imguiHudMs);

            ImGui::SeparatorText("GPU Stress & Quality");
            const char* presetNames[3] = {
                sim::kQualityPresets[0].name,
                sim::kQualityPresets[1].name,
                sim::kQualityPresets[2].name,
            };
            if (ImGui::Combo("Resolution", &tuning.qualityPreset, presetNames, 3)) {
                tuning.activeParticles = static_cast<int>(sim::kQualityPresets[tuning.qualityPreset].particleCount);
                actions.presetChanged = true;
            }
            ImGui::SliderInt("Particles", &tuning.activeParticles, 16384, static_cast<int>(vk::VulkanEngine::kMaxParticles));
            ImGui::SliderInt("Fluid Jacobi Iters", &tuning.pressureIters, 8, 48);
            tuning.pressureIters = (tuning.pressureIters / 2) * 2;
            ImGui::SliderInt("Sand Margolus Passes", &tuning.sandPasses, 1, 4);

            bool vsync = tuning.vsync;
            if (ImGui::Checkbox("VSync (FIFO)", &vsync)) {
                tuning.vsync = vsync;
                actions.vsyncChanged = true;
            }
            ImGui::SameLine();
            ImGui::Checkbox("Auto Chaos Stress", &state.chaosLoop);

            if (ImGui::Button("Chaos Burst [C]", ImVec2(160, 28))) {
                actions.requestChaosBurst = true;
            }
            ImGui::SameLine();
            if (ImGui::Button("Reset Arena", ImVec2(160, 28))) {
                actions.requestResetTerrain = true;
            }

            ImGui::SeparatorText("Fluid, Fire & Visuals");
            ImGui::SliderFloat("Vorticity", &tuning.vorticity, 0.0f, 45.0f);
            ImGui::SliderFloat("Fire Spread", &tuning.fireSpread, 0.0f, 0.65f);
            ImGui::SliderFloat("Bloom", &tuning.bloomIntensity, 0.0f, 1.8f);
            ImGui::SliderFloat("Ambient Light", &tuning.ambientLight, 0.12f, 0.90f);

            ImGui::SeparatorText("Gameplay & Hitboxes");
            ImGui::Checkbox("Show Hitboxes [H]", &tuning.showHitboxes);
            ImGui::SameLine();
            ImGui::Checkbox("Fluid Debug [V]", &tuning.showFluidDebug);

            bool god = world.godMode();
            if (ImGui::Checkbox("God Mode (Practice)", &god)) {
                world.setGodMode(god);
            }
            ImGui::SameLine();
            bool autoSp = world.autoSpawn();
            if (ImGui::Checkbox("Spawn Waves", &autoSp)) {
                world.setAutoSpawn(autoSp);
            }
            ImGui::SliderFloat("Player Hitbox", &world.configMut().playerRadius, 8.0f, 24.0f);
            ImGui::SliderFloat("Q Hitbox", &world.configMut().qRadius, 6.0f, 22.0f);

            ImGui::SeparatorText("NPC Cadence");
            ImGui::SliderFloat("Base Spawn (s)", &world.configMut().baseSpawnInterval, 0.45f, 3.50f);
            ImGui::SliderFloat("Min Spawn (s)", &world.configMut().minSpawnInterval, 0.20f, 1.50f);
            ImGui::SliderFloat("Min Spawn Dist", &world.configMut().npcMinSpawnDist, 200.0f, 540.0f);
            ImGui::SliderFloat("NPC Base Speed", &world.configMut().npcBaseSpeed, 50.0f, 160.0f);
            ImGui::SliderInt("Max Active NPCs", &world.configMut().maxActiveNpcs, 4, 36);
            ImGui::Text("Current Interval: %.2f s", world.currentSpawnInterval());
        }
        ImGui::End();
    }

    return actions;
}

} // namespace sandshot::ui
