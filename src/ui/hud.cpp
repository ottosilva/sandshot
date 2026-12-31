#include "ui/hud.hpp"

#include <imgui.h>

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>

namespace sandshot::ui {

namespace {

// ============================================================================
// Twilight Sanctuary Master Palette (UI/HUD Designer Specification)
// ============================================================================
constexpr ImU32 kObsidianDeep  = IM_COL32(8, 16, 26, 234);
constexpr ImU32 kObsidianTop   = IM_COL32(18, 34, 52, 228);
constexpr ImU32 kObsidianGlass = IM_COL32(11, 21, 32, 222);
constexpr ImU32 kDropShadow    = IM_COL32(2, 5, 10, 178);
constexpr ImU32 kGoldBright    = IM_COL32(255, 228, 143, 255);
constexpr ImU32 kGoldAntique   = IM_COL32(232, 194, 88, 232);
constexpr ImU32 kGoldMuted     = IM_COL32(158, 125, 52, 190);
constexpr ImU32 kTealArcane    = IM_COL32(50, 212, 220, 255);
constexpr ImU32 kTealBright    = IM_COL32(140, 244, 250, 255);
constexpr ImU32 kRubyBright    = IM_COL32(255, 77, 124, 255);
constexpr ImU32 kRubyCore      = IM_COL32(242, 36, 92, 255);
constexpr ImU32 kRubyDeep      = IM_COL32(130, 13, 48, 255);
constexpr ImU32 kRubySpec      = IM_COL32(255, 235, 242, 240);
constexpr ImU32 kAmberFire     = IM_COL32(255, 138, 36, 255);
constexpr ImU32 kSolarGold     = IM_COL32(255, 210, 74, 255);
constexpr ImU32 kTextIvory     = IM_COL32(248, 246, 238, 255);
constexpr ImU32 kTextSlate     = IM_COL32(155, 176, 196, 232);
constexpr ImU32 kAshBreak      = IM_COL32(217, 56, 70, 240);

ImU32 withAlpha(ImU32 col, float alphaScale) {
    const int a = static_cast<int>(std::clamp(static_cast<float>((col >> IM_COL32_A_SHIFT) & 0xFFu) * alphaScale, 0.0f, 255.0f));
    return (col & ~IM_COL32_A_MASK) | (static_cast<ImU32>(a) << IM_COL32_A_SHIFT);
}

ImU32 lerpColor(ImU32 a, ImU32 b, float t) {
    t = std::clamp(t, 0.0f, 1.0f);
    const auto ch = [t](ImU32 ca, ImU32 cb, int shift) -> ImU32 {
        const float va = static_cast<float>((ca >> shift) & 0xFFu);
        const float vb = static_cast<float>((cb >> shift) & 0xFFu);
        return static_cast<ImU32>(std::clamp(va + (vb - va) * t, 0.0f, 255.0f)) << shift;
    };
    return ch(a, b, IM_COL32_R_SHIFT) | ch(a, b, IM_COL32_G_SHIFT) |
           ch(a, b, IM_COL32_B_SHIFT) | ch(a, b, IM_COL32_A_SHIFT);
}

float easeOutCubic(float t) {
    t = std::clamp(t, 0.0f, 1.0f);
    const float u = 1.0f - t;
    return 1.0f - u * u * u;
}

float easeInQuad(float t) {
    t = std::clamp(t, 0.0f, 1.0f);
    return t * t;
}

ImFont* getTitleFont() {
    ImGuiIO& io = ImGui::GetIO();
    if (io.Fonts && io.Fonts->Fonts.Size > 1) {
        return io.Fonts->Fonts[1];
    }
    return ImGui::GetFont();
}

void formatDuration(float seconds, char* buf, std::size_t bufSz) {
    const int totalTenths = static_cast<int>(std::round(std::max(0.0f, seconds) * 10.0f));
    const int mins = totalTenths / 600;
    const int secs = (totalTenths / 10) % 60;
    const int tenths = totalTenths % 10;
    std::snprintf(buf, bufSz, "%02d:%02d.%d", mins, secs, tenths);
}

void copyStringToBuf(const std::string& src, char* dst, std::size_t dstSize) {
    if (dstSize == 0) return;
    const std::size_t n = std::min(src.size(), dstSize - 1);
    std::memcpy(dst, src.data(), n);
    dst[n] = '\0';
}

void beginAliasEdit(HudState& state) {
    copyStringToBuf(state.activeAlias, state.aliasDraft, sizeof(state.aliasDraft));
    state.editingAlias = true;
    state.focusAliasInput = true;
    state.aliasError.clear();
}

ImU32 difficultyColorU32(game::Difficulty d) {
    switch (d) {
        case game::Difficulty::Easy:   return IM_COL32(92, 224, 138, 255);
        case game::Difficulty::Medium: return IM_COL32(242, 180, 56, 255);
        case game::Difficulty::Hard:   return IM_COL32(242, 84, 84, 255);
        case game::Difficulty::Hardcore: return IM_COL32(199, 125, 255, 255);
    }
    return kGoldAntique;
}

// ============================================================================
// Reusable Twilight Sanctuary Vector Primitives (ImDrawList, Zero PNGs)
// ============================================================================
void drawDiamond(ImDrawList* dl, ImVec2 c, float rx, float ry, ImU32 col) {
    ImVec2 pts[4] = {
        {c.x, c.y - ry},
        {c.x + rx, c.y},
        {c.x, c.y + ry},
        {c.x - rx, c.y},
    };
    dl->AddConvexPolyFilled(pts, 4, col);
}

void buildChamferPts(ImVec2 pMin, ImVec2 pMax, float cut, ImVec2 out[8]) {
    const float c = std::min(cut, std::min((pMax.x - pMin.x) * 0.45f, (pMax.y - pMin.y) * 0.45f));
    out[0] = {pMin.x + c, pMin.y};
    out[1] = {pMax.x - c, pMin.y};
    out[2] = {pMax.x,     pMin.y + c};
    out[3] = {pMax.x,     pMax.y - c};
    out[4] = {pMax.x - c, pMax.y};
    out[5] = {pMin.x + c, pMax.y};
    out[6] = {pMin.x,     pMax.y - c};
    out[7] = {pMin.x,     pMin.y + c};
}

void drawChamferPanel(
    ImDrawList* dl,
    ImVec2 pMin,
    ImVec2 pMax,
    float cut,
    ImU32 fillTop,
    ImU32 fillBot,
    ImU32 borderCol,
    float borderW = 1.4f,
    bool drawShadow = true
) {
    ImVec2 pts[8];
    buildChamferPts(pMin, pMax, cut, pts);

    if (drawShadow) {
        ImVec2 sh[8];
        for (int i = 0; i < 8; ++i) sh[i] = {pts[i].x + 2.0f, pts[i].y + 3.0f};
        dl->AddConvexPolyFilled(sh, 8, kDropShadow);
    }

    dl->AddConvexPolyFilled(pts, 8, fillBot);

    const float c = std::min(cut, std::min((pMax.x - pMin.x) * 0.45f, (pMax.y - pMin.y) * 0.45f));
    const float glossBot = pMin.y + (pMax.y - pMin.y) * 0.48f;
    if (pMax.x - pMin.x > c * 2.0f + 2.0f && glossBot > pMin.y + 2.0f) {
        dl->AddRectFilledMultiColor(
            {pMin.x + c, pMin.y + 1.0f},
            {pMax.x - c, glossBot},
            fillTop, fillTop,
            withAlpha(fillBot, 0.0f), withAlpha(fillBot, 0.0f)
        );
        dl->AddLine(
            {pMin.x + c + 2.0f, pMin.y + 1.5f},
            {pMax.x - c - 2.0f, pMin.y + 1.5f},
            IM_COL32(255, 238, 185, 68),
            1.0f
        );
    }

    if (borderW > 0.0f) {
        dl->AddPolyline(pts, 8, borderCol, ImDrawFlags_Closed, borderW);
    }
}

void drawCornerClasps(ImDrawList* dl, ImVec2 pMin, ImVec2 pMax, float cut, float len = 11.0f, ImU32 col = kGoldBright) {
    const float c = std::min(cut, std::min((pMax.x - pMin.x) * 0.45f, (pMax.y - pMin.y) * 0.45f));
    const float lx = std::min(len, (pMax.x - pMin.x) * 0.25f);
    const float ly = std::min(len, (pMax.y - pMin.y) * 0.30f);

    ImVec2 tl[4] = {{pMin.x + c + lx, pMin.y}, {pMin.x + c, pMin.y}, {pMin.x, pMin.y + c}, {pMin.x, pMin.y + c + ly}};
    ImVec2 tr[4] = {{pMax.x - c - lx, pMin.y}, {pMax.x - c, pMin.y}, {pMax.x, pMin.y + c}, {pMax.x, pMin.y + c + ly}};
    ImVec2 bl[4] = {{pMin.x + c + lx, pMax.y}, {pMin.x + c, pMax.y}, {pMin.x, pMax.y - c}, {pMin.x, pMax.y - c - ly}};
    ImVec2 br[4] = {{pMax.x - c - lx, pMax.y}, {pMax.x - c, pMax.y}, {pMax.x, pMax.y - c}, {pMax.x, pMax.y - c - ly}};

    dl->AddPolyline(tl, 4, col, 0, 1.8f);
    dl->AddPolyline(tr, 4, col, 0, 1.8f);
    dl->AddPolyline(bl, 4, col, 0, 1.8f);
    dl->AddPolyline(br, 4, col, 0, 1.8f);
}

void drawFiligreeRule(ImDrawList* dl, float cx, float y, float halfW, ImU32 col = kGoldAntique, float alpha = 1.0f) {
    if (halfW < 10.0f) return;
    const ImU32 cMain = withAlpha(col, alpha);
    const ImU32 cGem  = withAlpha(kGoldBright, alpha);
    dl->AddTriangleFilled({cx - halfW, y}, {cx - 6.0f, y - 1.4f}, {cx - 6.0f, y + 1.4f}, cMain);
    dl->AddTriangleFilled({cx + halfW, y}, {cx + 6.0f, y + 1.4f}, {cx + 6.0f, y - 1.4f}, cMain);
    drawDiamond(dl, {cx, y}, 4.5f, 3.2f, cGem);
}

// ============================================================================
// Faceted Ruby Heart Vector Sprite (strictly convex polygons + gold bezel)
// ============================================================================
void drawRubyHeart(ImDrawList* dl, ImVec2 center, float baseR, float scale = 1.0f, float alpha = 1.0f, bool emptySocket = false) {
    const float r = baseR * scale;
    auto P = [center, r](float dx, float dy) -> ImVec2 {
        return {center.x + dx * r, center.y + dy * r};
    };

    const ImVec2 C  = P( 0.00f, -0.34f);
    const ImVec2 LT = P(-0.48f, -0.84f);
    const ImVec2 LO = P(-0.98f, -0.32f);
    const ImVec2 LB = P(-0.62f,  0.30f);
    const ImVec2 RT = P( 0.48f, -0.84f);
    const ImVec2 RO = P( 0.98f, -0.32f);
    const ImVec2 RB = P( 0.62f,  0.30f);
    const ImVec2 B  = P( 0.00f,  0.96f);
    const ImVec2 M  = P( 0.00f, -0.02f);

    if (emptySocket) {
        ImVec2 leftHalf[5]  = {C, LT, LO, LB, B};
        ImVec2 rightHalf[5] = {C, RT, RO, RB, B};
        dl->AddConvexPolyFilled(leftHalf, 5, withAlpha(IM_COL32(28, 12, 20, 232), alpha));
        dl->AddConvexPolyFilled(rightHalf, 5, withAlpha(IM_COL32(24, 10, 18, 232), alpha));
        ImVec2 rim[8] = {LT, LO, LB, B, RB, RO, RT, C};
        dl->AddPolyline(rim, 8, withAlpha(kGoldMuted, alpha), ImDrawFlags_Closed, 1.25f);
        return;
    }

    // 1. Soft crimson ambient aura
    dl->AddCircleFilled(center, r * 1.32f, withAlpha(IM_COL32(242, 36, 92, 42), alpha), 16);

    // 2. Dark ink silhouette contour (two scaled convex halves)
    auto Po = [center, r](float dx, float dy) -> ImVec2 {
        return {center.x + dx * r * 1.16f, center.y + dy * r * 1.16f};
    };
    ImVec2 outL[5] = {Po(0.00f, -0.34f), Po(-0.48f, -0.84f), Po(-0.98f, -0.32f), Po(-0.62f, 0.30f), Po(0.00f, 0.96f)};
    ImVec2 outR[5] = {Po(0.00f, -0.34f), Po( 0.48f, -0.84f), Po( 0.98f, -0.32f), Po( 0.62f, 0.30f), Po(0.00f, 0.96f)};
    dl->AddConvexPolyFilled(outL, 5, withAlpha(IM_COL32(10, 5, 14, 240), alpha));
    dl->AddConvexPolyFilled(outR, 5, withAlpha(IM_COL32(10, 5, 14, 240), alpha));

    // 3..6. Four ruby facets (lit upper-left -> mid upper-right -> bevel lower-left -> shadow lower-right)
    ImVec2 f1[4] = {C, LT, LO, M};
    ImVec2 f2[4] = {C, M, RO, RT};
    ImVec2 f3[4] = {M, LO, LB, B};
    ImVec2 f4[4] = {M, B, RB, RO};
    dl->AddConvexPolyFilled(f1, 4, withAlpha(kRubyBright, alpha));
    dl->AddConvexPolyFilled(f2, 4, withAlpha(IM_COL32(232, 26, 82, 255), alpha));
    dl->AddConvexPolyFilled(f3, 4, withAlpha(IM_COL32(182, 16, 62, 255), alpha));
    dl->AddConvexPolyFilled(f4, 4, withAlpha(kRubyDeep, alpha));

    // 7. Central luminous ruby table
    drawDiamond(dl, P(0.0f, 0.02f), r * 0.40f, r * 0.36f, withAlpha(kRubyCore, alpha));

    // 8. Crisp specular glint diamond + pinprick highlight
    drawDiamond(dl, P(-0.44f, -0.48f), r * 0.18f, r * 0.15f, withAlpha(kRubySpec, alpha));
    dl->AddCircleFilled(P(-0.22f, -0.56f), std::max(0.8f, r * 0.07f), withAlpha(kRubySpec, alpha), 8);

    // 9. Burnished gold bezel rim & top jewel clasp
    ImVec2 rim[8] = {LT, LO, LB, B, RB, RO, RT, C};
    dl->AddPolyline(rim, 8, withAlpha(IM_COL32(232, 194, 88, 215), alpha), ImDrawFlags_Closed, 1.3f);
    dl->AddCircleFilled(C, std::max(1.2f, r * 0.13f), withAlpha(kGoldBright, alpha), 8);
}

void drawFireballIcon(ImDrawList* dl, ImVec2 center, float size, bool ready) {
    const float r = size * 0.24f;
    const float a = ready ? 1.0f : 0.42f;
    const ImU32 outerCol = ImGui::GetColorU32(ImVec4(0.95f, 0.30f, 0.04f, a));
    const ImU32 midCol   = ImGui::GetColorU32(ImVec4(1.00f, 0.62f, 0.10f, a));
    const ImU32 coreCol  = ImGui::GetColorU32(ImVec4(1.00f, 0.96f, 0.72f, a));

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

void drawArcaneShiftIcon(ImDrawList* dl, ImVec2 center, float size, bool ready) {
    const float a = ready ? 1.0f : 0.42f;
    const ImU32 auraCol = ImGui::GetColorU32(ImVec4(0.18f, 0.78f, 0.96f, a));
    const ImU32 coreCol = ImGui::GetColorU32(ImVec4(0.76f, 0.97f, 1.00f, a));

    dl->AddCircle({center.x - size * 0.22f, center.y}, size * 0.14f, auraCol, 18, 2.0f);
    dl->AddLine({center.x - size * 0.18f, center.y}, {center.x + size * 0.18f, center.y}, auraCol, 4.0f);
    dl->AddLine({center.x - size * 0.08f, center.y}, {center.x + size * 0.20f, center.y}, coreCol, 2.0f);
    ImVec2 arrow[3] = {
        {center.x + size * 0.34f, center.y},
        {center.x + size * 0.08f, center.y - size * 0.22f},
        {center.x + size * 0.08f, center.y + size * 0.22f},
    };
    dl->AddTriangleFilled(arrow[0], arrow[1], arrow[2], auraCol);
    dl->AddCircleFilled({center.x + size * 0.16f, center.y}, size * 0.08f, coreCol);
}

void drawLolFlashIcon(ImDrawList* dl, ImVec2 center, float size, bool ready) {
    const float a = ready ? 1.0f : 0.42f;
    const ImU32 goldCol = ImGui::GetColorU32(ImVec4(0.98f, 0.86f, 0.14f, a));
    const ImU32 hotCol  = ImGui::GetColorU32(ImVec4(1.00f, 0.99f, 0.82f, a));

    for (int k = 0; k < 2; ++k) {
        const float rot = (k == 0) ? 0.0f : 0.785398f;
        const float rLong = size * (k == 0 ? 0.39f : 0.24f);
        const float rMid  = size * (k == 0 ? 0.10f : 0.075f);
        ImVec2 pts[8];
        for (int i = 0; i < 8; ++i) {
            const float ang = rot + static_cast<float>(i) * (3.14159265f * 0.25f);
            const float rad = (i % 2 == 0) ? rLong : rMid;
            pts[i] = {center.x + std::cos(ang) * rad, center.y + std::sin(ang) * rad};
        }
        for (int i = 0; i < 8; ++i) {
            dl->AddTriangleFilled(center, pts[i], pts[(i + 1) % 8], (k == 0) ? goldCol : hotCol);
        }
    }
    dl->AddCircleFilled(center, size * 0.11f, hotCol);
}

void drawCastigoIcon(ImDrawList* dl, ImVec2 center, float size, bool unlocked, bool inRange) {
    const float a = unlocked ? 1.0f : 0.48f;
    const ImU32 outerCol = inRange
        ? ImGui::GetColorU32(ImVec4(1.00f, 0.84f, 0.18f, a))
        : (unlocked ? ImGui::GetColorU32(ImVec4(0.98f, 0.56f, 0.14f, a))
                    : ImGui::GetColorU32(ImVec4(0.68f, 0.56f, 0.36f, a)));
    const ImU32 coreCol = inRange
        ? ImGui::GetColorU32(ImVec4(1.00f, 0.99f, 0.86f, a))
        : ImGui::GetColorU32(ImVec4(1.00f, 0.92f, 0.62f, a));

    // Divine Smite Lightning-Sword plunging vertically downward!
    ImVec2 upperBolt[3] = {
        {center.x + size * 0.04f, center.y - size * 0.40f},
        {center.x - size * 0.19f, center.y + size * 0.02f},
        {center.x + size * 0.05f, center.y + size * 0.02f},
    };
    ImVec2 lowerBolt[3] = {
        {center.x - size * 0.05f, center.y - size * 0.04f},
        {center.x + size * 0.19f, center.y - size * 0.04f},
        {center.x - size * 0.03f, center.y + size * 0.40f},
    };
    dl->AddTriangleFilled(upperBolt[0], upperBolt[1], upperBolt[2], outerCol);
    dl->AddTriangleFilled(lowerBolt[0], lowerBolt[1], lowerBolt[2], outerCol);
    dl->AddLine({center.x + size * 0.02f, center.y - size * 0.32f},
                {center.x - size * 0.02f, center.y + size * 0.30f}, coreCol, 2.2f);
    // Horizontal Smite crossguard / impact shockbar near bottom
    dl->AddLine({center.x - size * 0.24f, center.y + size * 0.24f},
                {center.x + size * 0.24f, center.y + size * 0.24f}, outerCol, 2.4f);
    dl->AddCircleFilled({center.x, center.y + size * 0.24f}, size * 0.08f, coreCol);
}

void drawChaosIcon(ImDrawList* dl, ImVec2 center, float size, bool ready) {
    const float a = ready ? 1.0f : 0.40f;
    const ImU32 ringCol  = ImGui::GetColorU32(ImVec4(0.98f, 0.18f, 0.12f, a));
    const ImU32 flameCol = ImGui::GetColorU32(ImVec4(1.00f, 0.56f, 0.10f, a));
    const ImU32 coreCol  = ImGui::GetColorU32(ImVec4(1.00f, 0.95f, 0.68f, a));

    dl->AddCircle(center, size * 0.33f, ringCol, 24, 2.5f);
    for (int i = 0; i < 8; ++i) {
        const float ang = static_cast<float>(i) * (3.14159265f * 0.25f) + 0.2f;
        const ImVec2 p0{center.x + std::cos(ang) * size * 0.10f, center.y + std::sin(ang) * size * 0.10f};
        const ImVec2 p1{center.x + std::cos(ang) * size * 0.38f, center.y + std::sin(ang) * size * 0.38f};
        dl->AddLine(p0, p1, flameCol, 2.8f);
    }
    dl->AddCircleFilled(center, size * 0.19f, ringCol);
    dl->AddCircleFilled(center, size * 0.12f, flameCol);
    dl->AddCircleFilled(center, size * 0.065f, coreCol);
}

void drawWaterBoltIcon(ImDrawList* dl, ImVec2 center, float size, bool ready) {
    const float r = size * 0.24f;
    const float a = ready ? 1.0f : 0.42f;
    const ImU32 outerCol = ImGui::GetColorU32(ImVec4(0.06f, 0.52f, 0.96f, a));
    const ImU32 midCol   = ImGui::GetColorU32(ImVec4(0.22f, 0.86f, 1.00f, a));
    const ImU32 coreCol  = ImGui::GetColorU32(ImVec4(0.90f, 0.98f, 1.00f, a));

    // Aerodynamic pressurized hydro-bolt matching Fireball Q silhouette in bright aqua water!
    ImVec2 tailPts[4] = {
        {center.x - size * 0.36f, center.y - size * 0.01f},
        {center.x + size * 0.06f, center.y - size * 0.20f},
        {center.x + size * 0.28f, center.y + size * 0.00f},
        {center.x + size * 0.04f, center.y + size * 0.20f},
    };
    dl->AddConvexPolyFilled(tailPts, 4, outerCol);
    dl->AddCircleFilled({center.x - size * 0.20f, center.y + size * 0.10f}, r * 0.36f, midCol);
    dl->AddCircleFilled({center.x - size * 0.06f, center.y - size * 0.12f}, r * 0.40f, midCol);
    dl->AddCircleFilled({center.x + size * 0.12f, center.y}, r * 0.92f, outerCol);
    dl->AddCircleFilled({center.x + size * 0.14f, center.y}, r * 0.66f, midCol);
    dl->AddCircleFilled({center.x + size * 0.16f, center.y - size * 0.03f}, r * 0.34f, coreCol);
}

void drawStormOverloadIcon(ImDrawList* dl, ImVec2 center, float size, bool ready) {
    const float a = ready ? 1.0f : 0.40f;
    const ImU32 ringCol = ImGui::GetColorU32(ImVec4(0.18f, 0.80f, 1.00f, a));
    const ImU32 boltCol = ImGui::GetColorU32(ImVec4(0.98f, 0.90f, 0.22f, a));
    const ImU32 hotCol  = ImGui::GetColorU32(ImVec4(0.94f, 0.99f, 1.00f, a));

    dl->AddCircle(center, size * 0.34f, ringCol, 24, 2.4f);
    // Crisp high-voltage lightning bolt
    ImVec2 topTri[3] = {
        {center.x + size * 0.06f, center.y - size * 0.30f},
        {center.x - size * 0.16f, center.y + size * 0.04f},
        {center.x + size * 0.04f, center.y + size * 0.04f},
    };
    ImVec2 botTri[3] = {
        {center.x - size * 0.04f, center.y - size * 0.02f},
        {center.x + size * 0.16f, center.y - size * 0.02f},
        {center.x - size * 0.08f, center.y + size * 0.31f},
    };
    dl->AddTriangleFilled(topTri[0], topTri[1], topTri[2], boltCol);
    dl->AddTriangleFilled(botTri[0], botTri[1], botTri[2], boltCol);
    dl->AddLine({center.x + size * 0.03f, center.y - size * 0.22f}, {center.x - size * 0.04f, center.y + size * 0.22f}, hotCol, 1.6f);
}

// Mathematically smooth GPU-interpolated radial dark feather (zero banding, zero box, melts into terrain!)
void drawSoftBackdrop(ImDrawList* dl, ImVec2 center, float rx, float ry, float maxAlpha = 0.42f) {
    constexpr int kSegs = 28;
    const ImU32 cCenter = IM_COL32(4, 9, 15, static_cast<int>(std::clamp(maxAlpha * 255.0f, 0.0f, 255.0f)));
    const ImU32 cEdge   = IM_COL32(4, 9, 15, 0);
    const ImVec2 uv     = ImGui::GetFontTexUvWhitePixel();

    dl->PrimReserve(kSegs * 3, kSegs + 1);
    const ImDrawIdx baseIdx = static_cast<ImDrawIdx>(dl->_VtxCurrentIdx);
    dl->PrimWriteVtx(center, uv, cCenter);
    for (int i = 0; i < kSegs; ++i) {
        const float ang = static_cast<float>(i) * (6.2831853f / static_cast<float>(kSegs));
        dl->PrimWriteVtx({center.x + std::cos(ang) * rx, center.y + std::sin(ang) * ry}, uv, cEdge);
    }
    for (int i = 0; i < kSegs; ++i) {
        const ImDrawIdx next = static_cast<ImDrawIdx>((i + 1) % kSegs);
        dl->PrimWriteIdx(baseIdx);
        dl->PrimWriteIdx(static_cast<ImDrawIdx>(baseIdx + 1 + i));
        dl->PrimWriteIdx(static_cast<ImDrawIdx>(baseIdx + 1 + next));
    }
}

// High-contrast crisp game text with soft dark halo + drop shadow (readable over grass, stone, water, or fire!)
void drawOutlinedText(ImDrawList* dl, ImFont* font, float px, ImVec2 pos, ImU32 col, const char* text, float alpha = 1.0f) {
    const ImU32 shHard = withAlpha(IM_COL32(4, 8, 14, 225), alpha);
    const ImU32 shSoft = withAlpha(IM_COL32(4, 8, 14, 145), alpha);
    dl->AddText(font, px, {pos.x - 1.0f, pos.y + 1.0f}, shSoft, text);
    dl->AddText(font, px, {pos.x + 1.0f, pos.y - 1.0f}, shSoft, text);
    dl->AddText(font, px, {pos.x + 1.5f, pos.y + 2.0f}, shHard, text);
    dl->AddText(font, px, pos, withAlpha(col, alpha), text);
}

void drawSkillSlot(
    ImDrawList* dl,
    ImVec2 topLeft,
    float boxSize,
    const std::string& keyLabel,
    float cooldownLeft,
    float cooldownMax,
    int iconKind,
    float readyFlash,
    bool electroMode = false
) {
    const ImVec2 botRight{topLeft.x + boxSize, topLeft.y + boxSize};
    const ImVec2 center{topLeft.x + boxSize * 0.5f, topLeft.y + boxSize * 0.5f};
    const bool ready = cooldownLeft <= 0.001f;
    const float rad = boxSize * 0.50f;

    // Soft floating ground shadow (zero outer container frame!)
    dl->AddCircleFilled({center.x + 1.5f, center.y + 3.0f}, rad + 2.5f, IM_COL32(2, 6, 11, 130), 28);

    // Translucent dark-glass medallion that lets the terrain peek softly beneath
    const ImU32 bgCol = (iconKind == 3 && !electroMode)
        ? IM_COL32(34, 10, 16, ready ? 175 : 150)
        : ((electroMode && (iconKind == 0 || iconKind == 3))
            ? IM_COL32(8, 22, 38, ready ? 180 : 152)
            : IM_COL32(8, 18, 30, ready ? 168 : 145));
    dl->AddCircleFilled(center, rad, bgCol, 28);

    // Subtle thin glowing ring when ready (no chunky square border!)
    ImU32 ringCol = ready ? withAlpha(kGoldAntique, 0.72f) : IM_COL32(110, 128, 148, 95);
    if (iconKind == 0 && electroMode && ready) ringCol = withAlpha(kTealBright, 0.90f);
    if (iconKind == 3 && ready) ringCol = electroMode ? withAlpha(kTealArcane, 0.90f) : withAlpha(kAmberFire, 0.85f);
    if (iconKind == 2 && ready) ringCol = withAlpha(kSolarGold, 0.85f);
    if (iconKind == 1 && ready) ringCol = withAlpha(kTealArcane, 0.80f);
    dl->AddCircle(center, rad, ringCol, 28, ready ? 1.8f : 1.1f);

    if (iconKind == 0) {
        if (electroMode) drawWaterBoltIcon(dl, center, boxSize * 0.90f, ready);
        else             drawFireballIcon(dl, center, boxSize * 0.90f, ready);
    } else if (iconKind == 1) drawArcaneShiftIcon(dl, center, boxSize * 0.90f, ready);
    else if (iconKind == 2) drawLolFlashIcon(dl, center, boxSize * 0.90f, ready);
    else {
        if (electroMode) drawStormOverloadIcon(dl, center, boxSize * 0.90f, ready);
        else             drawChaosIcon(dl, center, boxSize * 0.90f, ready);
    }

    if (!ready && cooldownMax > 0.001f) {
        const float frac = std::clamp(cooldownLeft / cooldownMax, 0.0f, 1.0f);
        // Translucent dark pie/sweep veil clipped inside circle + crisp arc progress ring
        dl->AddCircleFilled(center, rad - 1.0f, IM_COL32(4, 9, 16, 155), 28);
        const float startA = -1.5707963f;
        const float endA = startA + (1.0f - frac) * 6.2831853f;
        dl->PathClear();
        dl->PathArcTo(center, rad, startA, endA, 24);
        dl->PathStroke(iconKind == 1 ? kTealBright : kGoldBright, 0, 2.2f);

        char cdBuf[16];
        if (cooldownLeft >= 9.95f) std::snprintf(cdBuf, sizeof(cdBuf), "%.0f", std::ceil(cooldownLeft));
        else std::snprintf(cdBuf, sizeof(cdBuf), "%.1f", cooldownLeft);
        ImFont* font = ImGui::GetFont();
        const float cdPx = 18.0f;
        const ImVec2 txtSz = font->CalcTextSizeA(cdPx, FLT_MAX, 0.0f, cdBuf);
        drawOutlinedText(dl, font, cdPx, {center.x - txtSz.x * 0.5f, center.y - txtSz.y * 0.5f}, kTextIvory, cdBuf);
    }

    // Expanding ready pop ring
    if (readyFlash > 0.01f) {
        const float p = 1.0f - std::clamp(readyFlash / 0.35f, 0.0f, 1.0f);
        const ImU32 flashCol = (iconKind == 3) ? kAmberFire : kGoldBright;
        dl->AddCircle(center, rad + p * 8.0f, withAlpha(flashCol, 1.0f - p), 28, 2.2f * (1.0f - p) + 0.5f);
    }

    // Minimalist key label tucked cleanly at bottom of medallion (no boxy badge!)
    const std::string shortKey = (keyLabel.size() > 4) ? keyLabel.substr(0, 4) : keyLabel;
    ImFont* font = ImGui::GetFont();
    const float kSize = 13.0f;
    const ImVec2 ksz = font->CalcTextSizeA(kSize, FLT_MAX, 0.0f, shortKey.c_str());
    const ImVec2 kPos{center.x - ksz.x * 0.5f, botRight.y - 7.0f};
    dl->AddCircleFilled({center.x, botRight.y - 1.0f}, std::max(10.5f, ksz.x * 0.5f + 5.0f), IM_COL32(6, 12, 20, 210), 16);
    dl->AddCircle({center.x, botRight.y - 1.0f}, std::max(10.5f, ksz.x * 0.5f + 5.0f),
                  ready ? withAlpha(kGoldAntique, 0.78f) : IM_COL32(90, 106, 122, 130), 16, 1.0f);
    drawOutlinedText(dl, font, kSize, {kPos.x, kPos.y - 1.0f}, ready ? kGoldBright : IM_COL32(150, 164, 180, 220), shortKey.c_str());
}

void drawCastigoSlot(
    ImDrawList* dl,
    ImVec2 topLeft,
    float boxSize,
    const std::string& keyLabel,
    bool unlocked,
    bool inRange,
    float denyFlash,
    float tNow
) {
    const ImVec2 botRight{topLeft.x + boxSize, topLeft.y + boxSize};
    const ImVec2 center{topLeft.x + boxSize * 0.5f, topLeft.y + boxSize * 0.5f};
    const float rad = boxSize * 0.50f;
    const bool readyNow = unlocked && inRange;

    // Ground shadow + pulsing halo when Castigo is ready to execute!
    dl->AddCircleFilled({center.x + 1.5f, center.y + 3.0f}, rad + 2.5f, IM_COL32(2, 6, 11, 145), 28);
    if (readyNow) {
        const float pulse = 0.5f + 0.5f * std::sin(tNow * 14.0f);
        dl->AddCircleFilled(center, rad + 6.0f + pulse * 5.0f, withAlpha(kSolarGold, 0.24f + 0.22f * pulse), 28);
    } else if (unlocked) {
        const float pulse = 0.5f + 0.5f * std::sin(tNow * 7.5f);
        dl->AddCircleFilled(center, rad + 3.0f + pulse * 2.5f, withAlpha(kAmberFire, 0.18f + 0.14f * pulse), 28);
    }

    const ImU32 bgCol = readyNow
        ? IM_COL32(48, 34, 8, 215)
        : (unlocked ? IM_COL32(38, 18, 10, 198) : IM_COL32(16, 18, 26, 178));
    dl->AddCircleFilled(center, rad, bgCol, 28);

    ImU32 ringCol = readyNow ? kGoldBright : (unlocked ? kAmberFire : IM_COL32(126, 116, 98, 130));
    if (denyFlash > 0.05f) {
        ringCol = lerpColor(ringCol, kRubyBright, std::clamp(denyFlash * 2.0f, 0.0f, 1.0f));
    }
    dl->AddCircle(center, rad, ringCol, 28, readyNow ? 2.6f : (unlocked ? 2.0f : 1.3f));

    drawCastigoIcon(dl, center, boxSize * 0.90f, unlocked, inRange);

    ImFont* font = ImGui::GetFont();
    if (!unlocked) {
        const char* lockTxt = "<=300";
        const ImVec2 lsz = font->CalcTextSizeA(12.5f, FLT_MAX, 0.0f, lockTxt);
        drawOutlinedText(dl, font, 12.5f, {center.x - lsz.x * 0.5f, center.y - lsz.y * 0.5f + 1.0f},
                         IM_COL32(255, 224, 152, 235), lockTxt);
    } else if (!inRange) {
        const char* rngTxt = "RANGO";
        const ImVec2 rsz = font->CalcTextSizeA(11.0f, FLT_MAX, 0.0f, rngTxt);
        drawOutlinedText(dl, font, 11.0f, {center.x - rsz.x * 0.5f, center.y - rsz.y * 0.5f + 1.0f},
                         kAmberFire, rngTxt);
    }

    // Floating CASTIGO label tucked crisply above the medallion
    const char* cap = "CASTIGO";
    const ImVec2 csz = font->CalcTextSizeA(10.5f, FLT_MAX, 0.0f, cap);
    drawOutlinedText(dl, font, 10.5f, {center.x - csz.x * 0.5f, topLeft.y - 13.0f},
                     readyNow ? kGoldBright : (unlocked ? kAmberFire : kTextSlate), cap);

    // Key label badge at bottom
    const std::string shortKey = (keyLabel.size() > 4) ? keyLabel.substr(0, 4) : keyLabel;
    const float kSize = 13.0f;
    const ImVec2 ksz = font->CalcTextSizeA(kSize, FLT_MAX, 0.0f, shortKey.c_str());
    const ImVec2 kPos{center.x - ksz.x * 0.5f, botRight.y - 7.0f};
    dl->AddCircleFilled({center.x, botRight.y - 1.0f}, std::max(10.5f, ksz.x * 0.5f + 5.0f),
                        readyNow ? IM_COL32(58, 38, 6, 235) : IM_COL32(6, 12, 20, 210), 16);
    dl->AddCircle({center.x, botRight.y - 1.0f}, std::max(10.5f, ksz.x * 0.5f + 5.0f),
                  readyNow ? kGoldBright : (unlocked ? kAmberFire : IM_COL32(90, 106, 122, 130)), 16, 1.2f);
    drawOutlinedText(dl, font, kSize, {kPos.x, kPos.y - 1.0f},
                     readyNow ? kTextIvory : (unlocked ? kGoldBright : IM_COL32(165, 170, 180, 220)), shortKey.c_str());
}

void drawTargetIcon(ImDrawList* dl, ImVec2 c, float r, ImU32 col) {
    drawDiamond(dl, c, r * 0.72f, r * 0.72f, col);
    drawDiamond(dl, c, r * 0.34f, r * 0.34f, kObsidianDeep);
    dl->AddLine({c.x - r * 1.15f, c.y}, {c.x - r * 0.55f, c.y}, col, 1.5f);
    dl->AddLine({c.x + r * 0.55f, c.y}, {c.x + r * 1.15f, c.y}, col, 1.5f);
    dl->AddLine({c.x, c.y - r * 1.15f}, {c.x, c.y - r * 0.55f}, col, 1.5f);
    dl->AddLine({c.x, c.y + r * 0.55f}, {c.x, c.y + r * 1.15f}, col, 1.5f);
}

void drawStrideChevrons(ImDrawList* dl, ImVec2 c, float s, ImU32 col) {
    for (int i = 0; i < 2; ++i) {
        const float ox = (i == 0 ? -s * 0.45f : s * 0.30f);
        ImVec2 pts[3] = {
            {c.x + ox - s * 0.40f, c.y - s * 0.65f},
            {c.x + ox + s * 0.30f, c.y},
            {c.x + ox - s * 0.40f, c.y + s * 0.65f},
        };
        dl->AddPolyline(pts, 3, col, 0, 1.9f);
    }
}

void drawModalSanctuaryChrome() {
    ImDrawList* wdl = ImGui::GetWindowDrawList();
    const ImVec2 wMin = ImGui::GetWindowPos();
    const ImVec2 wSz  = ImGui::GetWindowSize();
    const ImVec2 wMax{wMin.x + wSz.x, wMin.y + wSz.y};

    // Soft golden top bar glow + double chamfer frame + corner clasps
    wdl->AddRectFilledMultiColor(
        {wMin.x + 16.0f, wMin.y + 3.0f},
        {wMax.x - 16.0f, wMin.y + 6.0f},
        IM_COL32(235, 130, 35, 0),
        IM_COL32(255, 224, 120, 255),
        IM_COL32(255, 224, 120, 255),
        IM_COL32(235, 130, 35, 0)
    );
    ImVec2 outerPts[8];
    buildChamferPts({wMin.x + 1.0f, wMin.y + 1.0f}, {wMax.x - 1.0f, wMax.y - 1.0f}, 11.0f, outerPts);
    wdl->AddPolyline(outerPts, 8, kGoldAntique, ImDrawFlags_Closed, 1.5f);

    ImVec2 innerPts[8];
    buildChamferPts({wMin.x + 5.0f, wMin.y + 5.0f}, {wMax.x - 5.0f, wMax.y - 5.0f}, 8.5f, innerPts);
    wdl->AddPolyline(innerPts, 8, IM_COL32(232, 194, 88, 65), ImDrawFlags_Closed, 1.0f);

    drawCornerClasps(wdl, {wMin.x + 1.0f, wMin.y + 1.0f}, {wMax.x - 1.0f, wMax.y - 1.0f}, 11.0f, 16.0f, kGoldBright);
}

void drawRebindRow(const char* label, SDL_Scancode sc, RebindAction action, HudState& state) {
    ImGui::TableNextRow();
    ImGui::TableSetColumnIndex(0);
    ImGui::AlignTextToFramePadding();
    ImGui::TextUnformatted(label);

    ImGui::TableSetColumnIndex(1);
    const bool listening = (state.rebinding == action);
    std::string btnLabel = listening
        ? std::string("Presiona tecla...##rb_") + label
        : core::KeyBindings::keyName(sc) + "##rb_" + label;

    if (listening) {
        ImGui::PushStyleColor(ImGuiCol_Button, ImVec4(0.85f, 0.52f, 0.12f, 1.0f));
    }
    if (ImGui::Button(btnLabel.c_str(), ImVec2(148.0f, 30.0f))) {
        state.rebinding = listening ? RebindAction::None : action;
    }
    if (listening) {
        ImGui::PopStyleColor();
    }
}

void drawCenteredText(ImFont* font, float size, const char* text, ImVec4 col) {
    const float avail = ImGui::GetContentRegionAvail().x;
    const ImVec2 sz = font->CalcTextSizeA(size, FLT_MAX, 0.0f, text);
    ImGui::SetCursorPosX(ImGui::GetCursorPosX() + std::max(0.0f, (avail - sz.x) * 0.5f));
    ImGui::PushFont(font, size);
    ImGui::TextColored(col, "%s", text);
    ImGui::PopFont();
}

void queueCallout(HudState& state, CalloutKind kind, std::string title, std::string sub, float duration,
                  game::PickupGroup group = game::PickupGroup::Treasure) {
    HudCallout next{kind, std::move(title), std::move(sub), 0.0f, duration, group};
    if (state.activeCallout.kind == CalloutKind::None) {
        state.activeCallout = std::move(next);
        return;
    }
    // Priority: HeartRevive > Overdrive25 > HeartSpawned > HeartCollected > StreakBroken
    if (static_cast<int>(kind) >= static_cast<int>(state.activeCallout.kind)) {
        // Fast-fade current callout and queue the higher-priority one immediately
        const float remaining = state.activeCallout.duration - state.activeCallout.age;
        if (remaining > 0.16f) {
            state.activeCallout.duration = state.activeCallout.age + 0.16f;
        }
        state.pendingCallout = std::move(next);
    } else if (state.pendingCallout.kind == CalloutKind::None ||
               static_cast<int>(kind) >= static_cast<int>(state.pendingCallout.kind)) {
        state.pendingCallout = std::move(next);
    }
}

void drawRecentAliasChips(HudState& state, HudActions& actions, const char* idPrefix, bool excludeActive) {
    std::vector<const std::string*> candidates;
    candidates.reserve(state.recentAliases.size());
    for (const auto& alias : state.recentAliases) {
        if (excludeActive && alias == state.activeAlias) continue;
        candidates.push_back(&alias);
        if (candidates.size() >= 5) break;
    }
    if (candidates.empty()) return;

    ImGui::PushFont(ImGui::GetFont(), 13.0f);
    ImGui::TextColored(ImVec4(0.68f, 0.76f, 0.84f, 0.90f), "Jugadores recientes:");
    ImGui::PopFont();

    const float spacing = 6.0f;
    float rowUsed = 0.0f;
    const float maxRowW = ImGui::GetContentRegionAvail().x;
    for (std::size_t i = 0; i < candidates.size(); ++i) {
        const std::string& alias = *candidates[i];
        const ImVec2 txtSz = ImGui::CalcTextSize(alias.c_str());
        const float chipW = std::min(maxRowW, txtSz.x + 18.0f);
        if (i > 0 && rowUsed + spacing + chipW <= maxRowW) {
            ImGui::SameLine(0.0f, spacing);
            rowUsed += spacing + chipW;
        } else {
            rowUsed = chipW;
        }
        std::string btnId = alias + "##chip_" + idPrefix + "_" + std::to_string(i);
        ImGui::PushStyleColor(ImGuiCol_Button, ImVec4(0.12f, 0.20f, 0.31f, 0.95f));
        ImGui::PushStyleColor(ImGuiCol_ButtonHovered, ImVec4(0.20f, 0.34f, 0.50f, 1.0f));
        if (ImGui::Button(btnId.c_str(), ImVec2(chipW, 26.0f))) {
            actions.aliasChanged = true;
            actions.pendingAlias = alias;
            state.editingAlias = false;
            state.needsInitialAlias = false;
            state.aliasError.clear();
        }
        ImGui::PopStyleColor(2);
    }
}

void drawInlineAliasSection(HudState& state, HudActions& actions, const char* idTag, bool showReassign) {
    if (!state.editingAlias) {
        std::string tblId = std::string("##AliasRow_") + idTag;
        if (ImGui::BeginTable(tblId.c_str(), 2, ImGuiTableFlags_SizingStretchProp)) {
            ImGui::TableSetupColumn("Player", ImGuiTableColumnFlags_WidthStretch);
            ImGui::TableSetupColumn("Action", ImGuiTableColumnFlags_WidthFixed, 122.0f);
            ImGui::TableNextRow();

            ImGui::TableSetColumnIndex(0);
            ImGui::AlignTextToFramePadding();
            ImGui::TextColored(ImVec4(0.66f, 0.75f, 0.84f, 0.92f), "Jugador:");
            ImGui::SameLine(0.0f, 6.0f);
            ImGui::TextColored(ImVec4(1.00f, 0.88f, 0.44f, 1.0f), "%s",
                               state.activeAlias.empty() ? "Jugador" : state.activeAlias.c_str());

            ImGui::TableSetColumnIndex(1);
            std::string changeLabel = std::string("Cambiar alias##") + idTag;
            ImGui::PushStyleColor(ImGuiCol_Button, ImVec4(0.13f, 0.22f, 0.33f, 0.95f));
            ImGui::PushStyleColor(ImGuiCol_ButtonHovered, ImVec4(0.20f, 0.34f, 0.50f, 1.0f));
            if (ImGui::Button(changeLabel.c_str(), ImVec2(-1.0f, 26.0f))) {
                beginAliasEdit(state);
            }
            ImGui::PopStyleColor(2);
            ImGui::EndTable();
        }

        if (showReassign && state.lastSavedRunId > 0 &&
            !state.lastSavedRunAlias.empty() && state.lastSavedRunAlias != state.activeAlias) {
            ImGui::PushFont(ImGui::GetFont(), 13.0f);
            ImGui::TextColored(ImVec4(0.72f, 0.80f, 0.88f, 0.90f),
                               "Partida guardada como: %s", state.lastSavedRunAlias.c_str());
            ImGui::PopFont();
            std::string reassignLabel = "Reasignar esta partida a " + state.activeAlias + "##reassign_" + idTag;
            ImGui::PushStyleColor(ImGuiCol_Button, ImVec4(0.18f, 0.42f, 0.30f, 0.95f));
            ImGui::PushStyleColor(ImGuiCol_ButtonHovered, ImVec4(0.24f, 0.54f, 0.38f, 1.0f));
            if (ImGui::Button(reassignLabel.c_str(), ImVec2(-1.0f, 26.0f))) {
                actions.reassignLastRunAlias = true;
            }
            ImGui::PopStyleColor(2);
        }
        return;
    }

    ImGui::TextColored(ImVec4(1.00f, 0.86f, 0.40f, 1.0f), "Cambiar alias del jugador:");
    if (state.focusAliasInput) {
        ImGui::SetKeyboardFocusHere();
        state.focusAliasInput = false;
    }
    ImGui::SetNextItemWidth(-1.0f);
    std::string inputId = std::string("##AliasEdit_") + idTag;
    const bool enterPressed = ImGui::InputTextWithHint(
        inputId.c_str(),
        "Nuevo alias (1-20 caracteres)...",
        state.aliasDraft,
        sizeof(state.aliasDraft),
        ImGuiInputTextFlags_EnterReturnsTrue | ImGuiInputTextFlags_AutoSelectAll
    );

    const float halfW = (ImGui::GetContentRegionAvail().x - 8.0f) * 0.5f;
    ImGui::PushStyleColor(ImGuiCol_Button, ImVec4(0.16f, 0.56f, 0.34f, 1.0f));
    ImGui::PushStyleColor(ImGuiCol_ButtonHovered, ImVec4(0.22f, 0.68f, 0.42f, 1.0f));
    const bool saveClicked = ImGui::Button((std::string("Guardar##save_") + idTag).c_str(), ImVec2(halfW, 28.0f));
    ImGui::PopStyleColor(2);

    ImGui::SameLine(0.0f, 8.0f);
    if (ImGui::Button((std::string("Cancelar##cancel_") + idTag).c_str(), ImVec2(halfW, 28.0f))) {
        state.editingAlias = false;
        state.aliasError.clear();
    }

    if (enterPressed || saveClicked) {
        const std::string clean = core::ScoreDb::sanitizeAlias(state.aliasDraft);
        if (clean.empty()) {
            state.aliasError = "Ingresa un alias válido (al menos 1 carácter).";
            state.focusAliasInput = true;
        } else {
            actions.aliasChanged = true;
            actions.pendingAlias = clean;
            state.editingAlias = false;
            state.aliasError.clear();
        }
    }

    if (!state.aliasError.empty()) {
        ImGui::PushFont(ImGui::GetFont(), 13.0f);
        ImGui::TextColored(ImVec4(1.0f, 0.45f, 0.35f, 1.0f), "%s", state.aliasError.c_str());
        ImGui::PopFont();
    }

    drawRecentAliasChips(state, actions, idTag, true);
}

bool drawLeaderboardContent(HudState& state, HudActions& actions, ImFont* titleFont, const char* backLabel) {
    drawCenteredText(titleFont, 28.0f, "RANKING TOP 10", ImVec4(1.00f, 0.84f, 0.34f, 1.0f));
    ImGui::Spacing();

    // Game Mode filter row (Todos / A · Clásico / B · Cortocircuito)
    const float modeFilterW = (ImGui::GetContentRegionAvail().x - 12.0f) / 3.0f;
    auto modeFilterBtn = [&](const char* label, int modeVal, ImVec4 activeCol) {
        const bool selected = (state.leaderboardModeFilter == modeVal);
        if (selected) {
            ImGui::PushStyleColor(ImGuiCol_Button, activeCol);
            ImGui::PushStyleColor(ImGuiCol_ButtonHovered, activeCol);
            ImGui::PushStyleColor(ImGuiCol_Text, ImVec4(1.0f, 1.0f, 1.0f, 1.0f));
        } else {
            ImGui::PushStyleColor(ImGuiCol_Button, ImVec4(0.11f, 0.16f, 0.24f, 0.92f));
            ImGui::PushStyleColor(ImGuiCol_ButtonHovered, ImVec4(0.18f, 0.26f, 0.38f, 1.0f));
            ImGui::PushStyleColor(ImGuiCol_Text, ImVec4(0.74f, 0.80f, 0.86f, 0.95f));
        }
        if (ImGui::Button(label, ImVec2(modeFilterW, 28.0f))) {
            if (state.leaderboardModeFilter != modeVal) {
                state.leaderboardModeFilter = modeVal;
                actions.leaderboardFilterChanged = true;
            }
        }
        ImGui::PopStyleColor(3);
    };
    modeFilterBtn("TODOS LOS MODOS##lm_all", -1, ImVec4(0.24f, 0.44f, 0.66f, 1.0f));
    ImGui::SameLine(0.0f, 6.0f);
    modeFilterBtn("A · CLÁSICO##lm_0",        0, ImVec4(0.80f, 0.48f, 0.10f, 1.0f));
    ImGui::SameLine(0.0f, 6.0f);
    modeFilterBtn("B · CORTOCIRCUITO##lm_1",  1, ImVec4(0.10f, 0.56f, 0.78f, 1.0f));
    ImGui::Spacing();

    const float filterW = (ImGui::GetContentRegionAvail().x - 24.0f) / 5.0f;
    auto filterBtn = [&](const char* label, int filterVal, ImVec4 activeCol) {
        const bool selected = (state.leaderboardFilter == filterVal);
        if (selected) {
            ImGui::PushStyleColor(ImGuiCol_Button, activeCol);
            ImGui::PushStyleColor(ImGuiCol_ButtonHovered, activeCol);
            ImGui::PushStyleColor(ImGuiCol_Text, ImVec4(1.0f, 1.0f, 1.0f, 1.0f));
        } else {
            ImGui::PushStyleColor(ImGuiCol_Button, ImVec4(0.11f, 0.16f, 0.24f, 0.92f));
            ImGui::PushStyleColor(ImGuiCol_ButtonHovered, ImVec4(0.18f, 0.26f, 0.38f, 1.0f));
            ImGui::PushStyleColor(ImGuiCol_Text, ImVec4(0.74f, 0.80f, 0.86f, 0.95f));
        }
        if (ImGui::Button(label, ImVec2(filterW, 30.0f))) {
            if (state.leaderboardFilter != filterVal) {
                state.leaderboardFilter = filterVal;
                actions.leaderboardFilterChanged = true;
            }
        }
        ImGui::PopStyleColor(3);
    };

    filterBtn("TODAS##lf_all",   -1, ImVec4(0.18f, 0.50f, 0.78f, 1.0f));
    ImGui::SameLine(0.0f, 6.0f);
    filterBtn("FÁCIL##lf_0",      0, ImVec4(0.16f, 0.58f, 0.32f, 1.0f));
    ImGui::SameLine(0.0f, 6.0f);
    filterBtn("MEDIO##lf_1",      1, ImVec4(0.84f, 0.54f, 0.10f, 1.0f));
    ImGui::SameLine(0.0f, 6.0f);
    filterBtn("DIFÍCIL##lf_2",    2, ImVec4(0.78f, 0.18f, 0.18f, 1.0f));
    ImGui::SameLine(0.0f, 6.0f);
    filterBtn("HARDCORE##lf_3",   3, ImVec4(0.48f, 0.18f, 0.72f, 1.0f));

    ImGui::Spacing();
    ImGui::Separator();
    ImGui::Spacing();

    if (state.topScores.empty()) {
        ImGui::Spacing();
        drawCenteredText(ImGui::GetFont(), 16.0f, "Aún no hay puntajes registrados.", ImVec4(0.72f, 0.78f, 0.85f, 0.90f));
        drawCenteredText(ImGui::GetFont(), 14.0f, "¡Termina una partida para entrar al Top 10!", ImVec4(0.56f, 0.72f, 0.86f, 0.85f));
        ImGui::Spacing();
    } else {
        const ImGuiTableFlags tableFlags = ImGuiTableFlags_RowBg | ImGuiTableFlags_BordersInnerH |
                                           ImGuiTableFlags_SizingStretchProp | ImGuiTableFlags_PadOuterX;
        if (ImGui::BeginTable("##Top10ScoresTable", 5, tableFlags)) {
            ImGui::TableSetupColumn("#",          ImGuiTableColumnFlags_WidthFixed, 38.0f);
            ImGui::TableSetupColumn("Alias",      ImGuiTableColumnFlags_WidthStretch);
            ImGui::TableSetupColumn("Puntaje",    ImGuiTableColumnFlags_WidthFixed, 86.0f);
            ImGui::TableSetupColumn("Tiempo",     ImGuiTableColumnFlags_WidthFixed, 92.0f);
            ImGui::TableSetupColumn("Dificultad", ImGuiTableColumnFlags_WidthFixed, 84.0f);
            ImGui::TableHeadersRow();

            for (std::size_t i = 0; i < state.topScores.size(); ++i) {
                const auto& entry = state.topScores[i];
                ImGui::TableNextRow(ImGuiTableRowFlags_None, 28.0f);

                const bool isLastRun = (state.lastSavedRunId > 0 && entry.id == state.lastSavedRunId);
                if (isLastRun) {
                    ImGui::TableSetBgColor(ImGuiTableBgTarget_RowBg1, IM_COL32(245, 196, 66, 46));
                }

                ImVec4 rankCol{0.76f, 0.82f, 0.88f, 1.0f};
                if (i == 0) rankCol = ImVec4(1.00f, 0.86f, 0.28f, 1.0f);
                else if (i == 1) rankCol = ImVec4(0.84f, 0.89f, 0.95f, 1.0f);
                else if (i == 2) rankCol = ImVec4(0.92f, 0.60f, 0.34f, 1.0f);

                ImGui::TableSetColumnIndex(0);
                ImGui::TextColored(rankCol, "#%zu", i + 1);

                ImGui::TableSetColumnIndex(1);
                const bool isActivePlayer = (!state.activeAlias.empty() && entry.alias == state.activeAlias);
                const ImVec4 aliasCol = isLastRun
                    ? ImVec4(1.00f, 0.94f, 0.62f, 1.0f)
                    : (isActivePlayer ? ImVec4(0.55f, 0.90f, 1.00f, 1.0f) : ImVec4(0.95f, 0.96f, 0.98f, 1.0f));
                ImGui::TextColored(aliasCol, "%s", entry.alias.c_str());

                ImGui::TableSetColumnIndex(2);
                ImGui::TextColored(ImVec4(1.00f, 0.95f, 0.78f, 1.0f), "%u", entry.score);

                ImGui::TableSetColumnIndex(3);
                char timeBuf[24];
                formatDuration(entry.survivalTime, timeBuf, sizeof(timeBuf));
                ImGui::TextColored(ImVec4(0.74f, 0.88f, 0.96f, 0.96f), "%s", timeBuf);

                ImGui::TableSetColumnIndex(4);
                ImVec4 diffCol{0.92f, 0.68f, 0.22f, 1.0f};
                if (entry.difficulty == game::Difficulty::Easy) {
                    diffCol = ImVec4(0.38f, 0.86f, 0.54f, 1.0f);
                } else if (entry.difficulty == game::Difficulty::Hard) {
                    diffCol = ImVec4(0.98f, 0.40f, 0.36f, 1.0f);
                } else if (entry.difficulty == game::Difficulty::Hardcore) {
                    diffCol = ImVec4(0.78f, 0.49f, 1.00f, 1.0f);
                }
                if (state.leaderboardModeFilter < 0) {
                    const char* mTag = (entry.gameMode == game::GameMode::ElectroCoop) ? " [B]" : " [A]";
                    ImGui::TextColored(diffCol, "%s%s", game::difficultyLabel(entry.difficulty), mTag);
                } else {
                    ImGui::TextColored(diffCol, "%s", game::difficultyLabel(entry.difficulty));
                }
            }
            ImGui::EndTable();
        }
    }

    ImGui::Spacing();
    if (!state.activeAlias.empty()) {
        std::string playerNote = "Jugador actual: " + state.activeAlias;
        drawCenteredText(ImGui::GetFont(), 13.5f, playerNote.c_str(), ImVec4(0.68f, 0.78f, 0.88f, 0.90f));
        ImGui::Spacing();
    }

    ImGui::PushStyleColor(ImGuiCol_Button, ImVec4(0.16f, 0.48f, 0.72f, 1.0f));
    ImGui::PushStyleColor(ImGuiCol_ButtonHovered, ImVec4(0.22f, 0.58f, 0.84f, 1.0f));
    const bool backClicked = ImGui::Button(backLabel, ImVec2(-1.0f, 40.0f));
    ImGui::PopStyleColor(2);
    return backClicked;
}

// ============================================================================
// Game Over 2x2 Stat Card Helper (drawn directly onto modal's WindowDrawList)
// ============================================================================
void drawStatCard(
    ImDrawList* wdl,
    ImFont* uiFont,
    ImFont* titleFont,
    ImVec2 pMin,
    ImVec2 pMax,
    ImU32 accentCol,
    const char* label,
    const char* valueText,
    ImU32 valueCol,
    const char* subText,
    ImU32 subCol,
    bool showX2Badge = false
) {
    drawChamferPanel(wdl, pMin, pMax, 6.0f, IM_COL32(15, 26, 40, 238), kObsidianDeep, withAlpha(accentCol, 0.55f), 1.2f, false);

    // Left 3px colored accent bar
    wdl->AddRectFilled({pMin.x + 2.0f, pMin.y + 8.0f}, {pMin.x + 5.0f, pMax.y - 8.0f}, accentCol, 1.5f);

    const float tx = pMin.x + 13.0f;
    wdl->AddText(uiFont, 11.0f, {tx, pMin.y + 7.0f}, kTextSlate, label);

    const float valPx = 23.0f;
    const ImVec2 valSz = titleFont->CalcTextSizeA(valPx, FLT_MAX, 0.0f, valueText);
    wdl->AddText(titleFont, valPx, {tx + 1.0f, pMin.y + 21.0f}, IM_COL32(0, 0, 0, 210), valueText);
    wdl->AddText(titleFont, valPx, {tx, pMin.y + 20.0f}, valueCol, valueText);

    if (showX2Badge) {
        const ImVec2 bMin{tx + valSz.x + 8.0f, pMin.y + 23.0f};
        const ImVec2 bMax{bMin.x + 30.0f, bMin.y + 18.0f};
        drawChamferPanel(wdl, bMin, bMax, 4.0f, kSolarGold, kAmberFire, kGoldBright, 1.2f, false);
        const ImVec2 bSz = titleFont->CalcTextSizeA(12.5f, FLT_MAX, 0.0f, "x2");
        wdl->AddText(titleFont, 12.5f,
                     {bMin.x + (30.0f - bSz.x) * 0.5f, bMin.y + (18.0f - bSz.y) * 0.5f},
                     IM_COL32(16, 10, 4, 255), "x2");
    }

    wdl->AddText(uiFont, 12.0f, {tx, pMax.y - 19.0f}, subCol, subText);
}

} // namespace

void resetHudRunAnimations(HudState& state) {
    state.prevScore = 0;
    state.scorePopTimer = 0.0f;
    for (auto& pip : state.scorePips) pip = ScorePip{};
    state.nextScorePip = 0;
    for (auto& wp : state.worldPointPops) wp = WorldPointPop{};
    state.nextWorldPointPop = 0;

    state.prevTotalHearts = 1;
    state.brokenHeartSlot = 0;
    state.heartGainTimer = 0.0f;
    state.heartBreakTimer = 0.0f;

    state.prevStreak = 0;
    state.brokenStreakCount = 0;
    state.streakHitTimer = 0.0f;
    state.streakBreakTimer = 0.0f;
    state.overdriveBlend = 0.0f;

    state.activeCallout = HudCallout{};
    state.pendingCallout = HudCallout{};

    for (int i = 0; i < 4; ++i) {
        state.prevCooldowns[i] = 0.0f;
        state.slotReadyFlash[i] = 0.0f;
    }
    state.prevDistanceKm = 0.0f;
    state.moveActivitySmoothed = 0.0f;
    state.gameOverRevealTimer = 0.0f;
    state.lastTallyTickIdx = -1;
    state.playedNewRecordFanfare = false;
    state.wasRunningLastFrame = true;
}

void pushHudNotice(HudState& state, const game::HudNotice& notice) {
    using game::HudNoticeKind;
    char buf[96];
    switch (notice.kind) {
        case HudNoticeKind::KillScore: {
            // Coalesce rapid same-frame multi-kills (e.g., R blast or Q splash) into one crisp "+16" pip!
            bool merged = false;
            for (auto& existing : state.scorePips) {
                if (existing.active && existing.age < 0.09f) {
                    existing.delta += static_cast<int>(notice.value);
                    existing.age = 0.0f;
                    merged = true;
                    break;
                }
            }
            if (!merged) {
                ScorePip& pip = state.scorePips[static_cast<std::size_t>(state.nextScorePip)];
                state.nextScorePip = (state.nextScorePip + 1) % static_cast<int>(state.scorePips.size());
                pip.delta = static_cast<int>(notice.value);
                pip.age = 0.0f;
                pip.jitterX = static_cast<float>((state.nextScorePip % 3) - 1) * 10.0f;
                pip.active = true;
            }
            state.scorePopTimer = 0.24f;
            break;
        }
        case HudNoticeKind::StreakX2Activated: {
            queueCallout(state, CalloutKind::Overdrive25,
                         "¡RACHA x25 - PUNTOS x2!",
                         "CADA BAJA OTORGA DOBLE PUNTAJE", 2.35f);
            break;
        }
        case HudNoticeKind::StreakBroken: {
            state.brokenStreakCount = notice.value;
            state.streakBreakTimer = 0.65f;
            if (notice.value >= 10u) {
                std::snprintf(buf, sizeof(buf), "RACHA DE %u TERMINADA", notice.value);
                queueCallout(state, CalloutKind::StreakBroken,
                             buf, "VUELVE A ENCADENAR Q PARA x2", 1.85f);
            }
            break;
        }
        case HudNoticeKind::HeartSpawned: {
            queueCallout(state, CalloutKind::HeartSpawned,
                         "¡CORAZÓN EN LA ARENA!",
                         "RECÓGELO PARA GANAR +1 VIDA EXTRA", 2.25f);
            break;
        }
        case HudNoticeKind::HeartCollected: {
            state.heartGainTimer = 0.70f;
            std::snprintf(buf, sizeof(buf), "VIDAS ACTIVAS: %u", notice.value);
            queueCallout(state, CalloutKind::HeartCollected,
                         "+1 CORAZÓN DE VIDA", buf, 1.95f);
            break;
        }
        case HudNoticeKind::ReviveTriggered: {
            state.brokenHeartSlot = std::clamp(static_cast<int>(notice.value), 0, 4);
            state.heartBreakTimer = 0.65f;
            queueCallout(state, CalloutKind::HeartRevive,
                         "¡SEGUNDA OPORTUNIDAD!",
                         "CORAZÓN CONSUMIDO · INVULNERABLE", 2.25f);
            break;
        }
        case HudNoticeKind::PickupGrabbed: {
            if (notice.value > 0u) {
                WorldPointPop& wp = state.worldPointPops[static_cast<std::size_t>(state.nextWorldPointPop)];
                state.nextWorldPointPop = (state.nextWorldPointPop + 1) % static_cast<int>(state.worldPointPops.size());
                wp.worldPos = notice.worldPos;
                wp.points = notice.value;
                wp.group = notice.group;
                wp.age = 0.0f;
                wp.duration = notice.isMajorBurst ? 1.24f : 0.88f;
                wp.jitterX = static_cast<float>((state.nextWorldPointPop % 5) - 2) * 8.0f;
                wp.isBig = notice.isMajorBurst;
                wp.isX2 = notice.bonus;
                wp.active = true;
            }
            if (!notice.title.empty()) {
                std::string subLine = notice.detail;
                if (notice.value > 0u) {
                    char ptTag[32];
                    std::snprintf(ptTag, sizeof(ptTag), "+%u PTS · ", notice.value);
                    subLine = std::string(ptTag) + subLine;
                }
                queueCallout(state, CalloutKind::PickupGrabbed,
                             notice.title, std::move(subLine), 1.95f, notice.group);
            }
            break;
        }
        case HudNoticeKind::BossSpawned:
        case HudNoticeKind::BossPhase2: {
            queueCallout(state, CalloutKind::BossAlert, notice.title, notice.detail, 2.75f, notice.group);
            break;
        }
        case HudNoticeKind::BossExecuteReady: {
            queueCallout(state, CalloutKind::BossExecute, notice.title, notice.detail, 2.90f, game::PickupGroup::Treasure);
            break;
        }
        case HudNoticeKind::BossDefeated: {
            if (notice.value > 0u) {
                WorldPointPop& wp = state.worldPointPops[static_cast<std::size_t>(state.nextWorldPointPop)];
                state.nextWorldPointPop = (state.nextWorldPointPop + 1) % static_cast<int>(state.worldPointPops.size());
                wp.worldPos = notice.worldPos;
                wp.points = notice.value;
                wp.group = game::PickupGroup::Treasure;
                wp.age = 0.0f;
                wp.duration = 1.45f;
                wp.jitterX = 0.0f;
                wp.isBig = true;
                wp.isX2 = notice.bonus;
                wp.active = true;
            }
            queueCallout(state, CalloutKind::BossVictory, notice.title, notice.detail, 3.10f, game::PickupGroup::Treasure);
            break;
        }
        case HudNoticeKind::BossSafeRevive: {
            state.brokenHeartSlot = std::clamp(static_cast<int>(notice.value), 0, 4);
            state.heartBreakTimer = 0.65f;
            queueCallout(state, CalloutKind::HeartRevive, notice.title, notice.detail, 2.10f, game::PickupGroup::Control);
            break;
        }
        case HudNoticeKind::CastigoFeedback: {
            queueCallout(state, CalloutKind::CastigoHint, notice.title, notice.detail, 1.45f, game::PickupGroup::Treasure);
            break;
        }
    }
}

namespace {

ImU32 groupPrimaryColor(game::PickupGroup g) {
    using game::PickupGroup;
    switch (g) {
        case PickupGroup::Treasure: return IM_COL32(255, 214, 58, 255);
        case PickupGroup::Attack:   return IM_COL32(255, 114, 48, 255);
        case PickupGroup::Control:  return IM_COL32(98, 216, 255, 255);
        case PickupGroup::Tempo:    return IM_COL32(72, 240, 146, 255);
    }
    return kGoldBright;
}

ImU32 groupSecondaryColor(game::PickupGroup g) {
    using game::PickupGroup;
    switch (g) {
        case PickupGroup::Treasure: return IM_COL32(255, 248, 194, 255);
        case PickupGroup::Attack:   return IM_COL32(52, 232, 252, 255);
        case PickupGroup::Control:  return IM_COL32(230, 248, 255, 255);
        case PickupGroup::Tempo:    return IM_COL32(198, 112, 255, 255);
    }
    return kTextIvory;
}

ImU32 pickupPrimaryColor(game::PickupKind k) {
    using game::PickupKind;
    switch (k) {
        case PickupKind::GoldCoins:      return IM_COL32(255, 214, 58, 255);
        case PickupKind::GoldJackpot:    return IM_COL32(255, 192, 42, 255);
        case PickupKind::BounceQ:        return IM_COL32(52, 232, 252, 255);
        case PickupKind::RapidQ:         return IM_COL32(255, 118, 36, 255);
        case PickupKind::TripleQ:        return IM_COL32(255, 168, 48, 255);
        case PickupKind::ExplosiveKills: return IM_COL32(255, 78, 96, 255);
        case PickupKind::SlowMinions:    return IM_COL32(96, 214, 255, 255);
        case PickupKind::ArcaneShield:   return IM_COL32(210, 244, 255, 255);
        case PickupKind::ResetCooldowns: return IM_COL32(196, 116, 255, 255);
        case PickupKind::SpeedHaste:     return IM_COL32(72, 240, 146, 255);
        default:                         return kGoldBright;
    }
}

void drawPickupsAndBuffWorldOverlays(
    ImDrawList* dl,
    const game::ArenaWorld& world,
    const vk::VulkanEngine& engine,
    const HudState& state,
    ImFont* uiFont,
    ImFont* titleFont,
    ImVec2 disp,
    float tNow
) {
    const auto& cfg   = world.config();
    const auto& p     = world.player();
    const auto& buffs = world.activeBuffs();

    auto toScr = [&](game::Vec2 pos, float z = 0.0f) -> ImVec2 {
        const auto s = engine.arenaToScreen(pos, z, cfg.width, cfg.height);
        return {s.x, s.y};
    };

    // 1. Subtle frost rings under slowed enemies (works identically for lancers & robot chickens!)
    if (buffs.slowMinionsTimer > 0.01f) {
        const float fade = std::clamp(buffs.slowMinionsTimer, 0.0f, 1.0f);
        for (const auto& n : world.npcs()) {
            const ImVec2 sc = toScr(n.pos, 2.0f);
            dl->AddCircle(sc, 15.0f, withAlpha(IM_COL32(96, 214, 255, 200), fade), 18, 1.8f);
        }
    }

    // 2. Player active buff auras (Shield bubble + Haste wind rings)
    if (world.isAlive()) {
        const ImVec2 pScr = toScr(p.pos, 14.0f);
        if (buffs.hasShield) {
            const float pulse = 0.5f + 0.5f * std::sin(tNow * 6.5f);
            dl->AddCircleFilled(pScr, 24.0f, IM_COL32(140, 234, 255, 36), 28);
            dl->AddCircle(pScr, 24.0f + pulse * 2.0f, IM_COL32(215, 248, 255, 220), 28, 2.2f);
        }
        if (buffs.speedHasteTimer > 0.01f) {
            const ImVec2 foot = toScr(p.pos, 2.0f);
            dl->AddCircle(foot, 19.0f + std::fmod(tNow * 24.0f, 10.0f),
                          IM_COL32(74, 236, 134, 150), 22, 1.8f);
        }
    }

    // 3. Minimalist whisper labels & subtle compass pointers for the real Vulkan 2.5D Floating Orbs
    const ImVec2 pScr = toScr(p.pos, 12.0f);
    bool drewCoinPointer = false;
    for (const auto& pk : world.floorPickups()) {
        const float remain = pk.maxLife - pk.age;
        if (remain < 3.0f && std::sin(tNow * 22.0f) < -0.25f) continue;

        const ImU32 col = pickupPrimaryColor(pk.kind);
        const bool isCoin = (pk.kind == game::PickupKind::GoldCoins);
        const float bob = std::sin(tNow * (isCoin ? 5.2f : 3.6f) + static_cast<float>(pk.id & 63u) * 1.37f) * (isCoin ? 2.4f : 3.6f);
        const ImVec2 baseScr = toScr(pk.pos, 2.0f);

        if (isCoin) {
            if (!drewCoinPointer && world.isAlive()) {
                const float dx = baseScr.x - pScr.x, dy = baseScr.y - pScr.y;
                const float dist = std::hypot(dx, dy);
                if (dist > 118.0f) {
                    drewCoinPointer = true;
                    const float ux = dx / dist, uy = dy / dist;
                    const float px = -uy, py = ux;
                    const float orbR = 40.0f;
                    dl->AddTriangleFilled(
                        {pScr.x + ux * (orbR + 10.0f), pScr.y + uy * (orbR + 10.0f)},
                        {pScr.x + ux * orbR + px * 5.2f, pScr.y + uy * orbR + py * 5.2f},
                        {pScr.x + ux * orbR - px * 5.2f, pScr.y + uy * orbR - py * 5.2f},
                        IM_COL32(255, 218, 64, 220));
                }
            }
            continue;
        }

        const ImVec2 labelAnchor = toScr(pk.pos, 32.0f + bob);
        const auto* meta = game::findPickupMeta(pk.kind);
        if (meta) {
            const ImVec2 tsz = uiFont->CalcTextSizeA(11.5f, FLT_MAX, 0.0f, meta->shortTag);
            drawSoftBackdrop(dl, {labelAnchor.x, labelAnchor.y - 4.0f}, tsz.x * 0.55f + 8.0f, 8.5f, 0.42f);
            drawOutlinedText(dl, uiFont, 11.5f, {labelAnchor.x - tsz.x * 0.5f, labelAnchor.y - 10.0f},
                             withAlpha(col, 0.94f), meta->shortTag);
        }

        if (world.isAlive()) {
            const float dx = baseScr.x - pScr.x, dy = baseScr.y - pScr.y;
            const float dist = std::hypot(dx, dy);
            if (dist > 118.0f) {
                const float ux = dx / dist, uy = dy / dist;
                const float px = -uy, py = ux;
                const float orbR = 40.0f;
                dl->AddTriangleFilled(
                    {pScr.x + ux * (orbR + 10.0f), pScr.y + uy * (orbR + 10.0f)},
                    {pScr.x + ux * orbR + px * 5.2f, pScr.y + uy * orbR + py * 5.2f},
                    {pScr.x + ux * orbR - px * 5.2f, pScr.y + uy * orbR - py * 5.2f},
                    withAlpha(col, 0.88f));
            }
        }
    }

    // 4. Juicy World-Space -> Score-Counter "+POINTS" Flying Animation!
    const ImVec2 scoreTarget{disp.x * 0.5f, 30.0f};
    for (const auto& wp : state.worldPointPops) {
        if (!wp.active || wp.points == 0u) continue;
        const float u = std::clamp(wp.age / std::max(0.1f, wp.duration), 0.0f, 1.0f);
        const ImU32 c1 = groupPrimaryColor(wp.group);
        const ImU32 c2 = groupSecondaryColor(wp.group);

        const ImVec2 origin = toScr(wp.worldPos, 24.0f);
        const ImVec2 hoverPos{origin.x + wp.jitterX, origin.y - (wp.isBig ? 54.0f : 36.0f)};

        ImVec2 drawPos{};
        float textScale = 1.0f;
        float alpha = 1.0f;

        if (u < 0.52f) {
            const float p1 = u / 0.52f;
            const float rise = easeOutCubic(p1);
            drawPos = {origin.x + wp.jitterX * rise, origin.y - (wp.isBig ? 54.0f : 36.0f) * rise};
            if (p1 < 0.28f) {
                const float ep = p1 / 0.28f;
                textScale = 0.48f + 0.94f * easeOutCubic(ep);
            } else {
                const float settle = (p1 - 0.28f) / 0.72f;
                textScale = 1.42f - 0.34f * easeOutCubic(settle);
            }
            alpha = 1.0f;
        } else {
            const float p2 = (u - 0.52f) / 0.48f;
            const float t = p2 * p2 * (3.0f - 2.0f * p2);
            const ImVec2 ctrl{
                (hoverPos.x + scoreTarget.x) * 0.5f + (hoverPos.x < scoreTarget.x ? -42.0f : 42.0f),
                std::min(hoverPos.y, scoreTarget.y) - 30.0f
            };
            const float inv = 1.0f - t;
            drawPos = {
                inv * inv * hoverPos.x + 2.0f * inv * t * ctrl.x + t * t * scoreTarget.x,
                inv * inv * hoverPos.y + 2.0f * inv * t * ctrl.y + t * t * scoreTarget.y
            };
            textScale = 1.08f * (1.0f - 0.45f * t);
            alpha = (p2 > 0.78f) ? (1.0f - (p2 - 0.78f) / 0.22f) : 1.0f;

            for (int k = 1; k <= 3; ++k) {
                const float tk = std::max(0.0f, t - static_cast<float>(k) * 0.055f);
                const float ik = 1.0f - tk;
                const ImVec2 tp{
                    ik * ik * hoverPos.x + 2.0f * ik * tk * ctrl.x + tk * tk * scoreTarget.x,
                    ik * ik * hoverPos.y + 2.0f * ik * tk * ctrl.y + tk * tk * scoreTarget.y
                };
                const float tr = (wp.isBig ? 3.8f : 2.6f) * (1.0f - static_cast<float>(k) * 0.22f);
                dl->AddCircleFilled(tp, tr, withAlpha((k & 1) ? c2 : c1, alpha * (0.72f - static_cast<float>(k) * 0.16f)), 10);
            }
        }

        char ptBuf[32];
        if (wp.isBig) {
            if (wp.isX2) std::snprintf(ptBuf, sizeof(ptBuf), "+%u PTS x2!", wp.points);
            else         std::snprintf(ptBuf, sizeof(ptBuf), "+%u PTS", wp.points);
        } else {
            std::snprintf(ptBuf, sizeof(ptBuf), "+%u", wp.points);
        }

        const float px = (wp.isBig ? 22.5f : 17.0f) * textScale;
        const ImVec2 sz = titleFont->CalcTextSizeA(px, FLT_MAX, 0.0f, ptBuf);
        drawSoftBackdrop(dl, drawPos, sz.x * 0.60f + 10.0f, sz.y * 0.62f + 5.0f, 0.52f * alpha);
        drawOutlinedText(dl, titleFont, px, {drawPos.x - sz.x * 0.5f, drawPos.y - sz.y * 0.5f},
                         wp.isX2 ? kSolarGold : c1, ptBuf, alpha);
    }
}

} // namespace

HudActions drawGameHudAndProfiler(
    game::ArenaWorld& world,
    const vk::VulkanEngine& engine,
    vk::SimTuning& tuning,
    core::UserSettings& settings,
    audio::SoundEngine& sound,
    HudState& state
) {
    HudActions actions{};
    const ImGuiIO& io = ImGui::GetIO();
    const ImVec2 disp = io.DisplaySize;
    const float uiDt = std::clamp(io.DeltaTime, 0.0005f, 0.05f);
    const float tNow = static_cast<float>(ImGui::GetTime());

    // Gameplay HUD draws on BackgroundDrawList so menus/modals ALWAYS sit crisply ABOVE it!
    ImDrawList* bgDl = ImGui::GetBackgroundDrawList();
    const auto& p = world.player();
    const auto& cfg = world.config();
    ImFont* uiFont = ImGui::GetFont();
    ImFont* titleFont = getTitleFont();

    // --- 0. Tick HUD micro-animation timers ---
    {
        if (world.survivalTime() < 0.04f && state.prevScore > 0u) {
            resetHudRunAnimations(state);
        }

        if (world.score() > state.prevScore) {
            state.scorePopTimer = 0.24f;
        }
        state.prevScore = world.score();
        state.scorePopTimer = std::max(0.0f, state.scorePopTimer - uiDt);

        for (auto& pip : state.scorePips) {
            if (!pip.active) continue;
            pip.age += uiDt;
            if (pip.age >= 0.65f) pip.active = false;
        }
        for (auto& wp : state.worldPointPops) {
            if (!wp.active) continue;
            wp.age += uiDt;
            if (wp.age >= wp.duration) {
                wp.active = false;
                state.scorePopTimer = 0.24f;
            }
        }

        const int curHearts = world.totalHearts();
        if (curHearts > state.prevTotalHearts && state.heartGainTimer <= 0.0f) {
            state.heartGainTimer = 0.70f;
        } else if (curHearts < state.prevTotalHearts && world.isAlive() && state.heartBreakTimer <= 0.0f) {
            state.brokenHeartSlot = std::clamp(curHearts, 0, 4);
            state.heartBreakTimer = 0.65f;
        }
        state.prevTotalHearts = curHearts;
        state.heartGainTimer = std::max(0.0f, state.heartGainTimer - uiDt);
        state.heartBreakTimer = std::max(0.0f, state.heartBreakTimer - uiDt);

        const std::uint32_t curStreak = world.skillshotStreak();
        if (curStreak > state.prevStreak) {
            state.streakHitTimer = 0.22f;
        }
        state.prevStreak = curStreak;
        state.streakHitTimer = std::max(0.0f, state.streakHitTimer - uiDt);
        state.streakBreakTimer = std::max(0.0f, state.streakBreakTimer - uiDt);

        const float targetOv = world.isDoubleScoreActive() ? 1.0f : 0.0f;
        state.overdriveBlend += (targetOv - state.overdriveBlend) * std::min(1.0f, uiDt * 8.5f);

        // Callout queue tick
        if (state.activeCallout.kind != CalloutKind::None) {
            state.activeCallout.age += uiDt;
            if (state.activeCallout.age >= state.activeCallout.duration) {
                if (state.pendingCallout.kind != CalloutKind::None) {
                    state.activeCallout = std::move(state.pendingCallout);
                    state.pendingCallout = HudCallout{};
                } else {
                    state.activeCallout = HudCallout{};
                }
            }
        }

        // Skill ready flash triggers
        const float curCds[4] = {p.qCooldownLeft, p.eCooldownLeft, p.fCooldownLeft, p.rCooldownLeft};
        for (int i = 0; i < 4; ++i) {
            if (state.prevCooldowns[i] > 0.01f && curCds[i] <= 0.001f) {
                state.slotReadyFlash[i] = 0.35f;
            }
            state.prevCooldowns[i] = curCds[i];
            state.slotReadyFlash[i] = std::max(0.0f, state.slotReadyFlash[i] - uiDt);
        }

        // Live movement activity bar for the km odometer wing
        const float curKm = world.distanceKm();
        const float deltaKm = std::max(0.0f, curKm - state.prevDistanceKm);
        state.prevDistanceKm = curKm;
        const float maxKmPerSec = cfg.playerSpeed / std::max(1.0f, cfg.unitsPerKm);
        const float instAct = std::clamp((deltaKm / uiDt) / std::max(0.001f, maxKmPerSec), 0.0f, 1.0f);
        state.moveActivitySmoothed += (instAct - state.moveActivitySmoothed) * std::min(1.0f, uiDt * 9.0f);

        // Game Over reveal timer (Balatro-style ascending score tally ticks + New Record fanfare!)
        if (state.wasRunningLastFrame && world.isRunOver()) {
            state.gameOverRevealTimer = 0.0f;
            state.lastTallyTickIdx = -1;
            state.playedNewRecordFanfare = false;
        }
        if (world.isRunOver()) {
            const float prevReveal = state.gameOverRevealTimer;
            state.gameOverRevealTimer = std::min(2.0f, state.gameOverRevealTimer + uiDt);
            if (!state.showMainMenu && state.lastRunBreakdown.finalScore > 0u) {
                if (state.gameOverRevealTimer <= 0.68f) {
                    const int tickIdx = static_cast<int>(std::floor(state.gameOverRevealTimer / 0.052f));
                    if (tickIdx > state.lastTallyTickIdx && tickIdx < 13) {
                        state.lastTallyTickIdx = tickIdx;
                        sound.play(game::AudioCueKind::ScoreTallyTick, 0.0f, 0.65f, 1.0f, static_cast<std::int16_t>(tickIdx), 0);
                    }
                } else if (prevReveal <= 0.68f && state.lastRunWasNewBest && !state.playedNewRecordFanfare) {
                    state.playedNewRecordFanfare = true;
                    sound.play(game::AudioCueKind::NewRecordFanfare, 0.0f, 0.95f, 1.0f, 0, game::AudioCueFlag::StereoWide);
                }
            }
        }
        state.wasRunningLastFrame = !world.isRunOver();
    }

    // --- 1. Frameless Floating Gameplay HUD (melts directly over the glade terrain — zero boxes/frames!) ---
    if (!state.showMainMenu || state.hasStartedOnce) {
        // Draw shared floating-orb micro-labels, buff auras & flying +PTS across BOTH scenarios!
        drawPickupsAndBuffWorldOverlays(bgDl, world, engine, state, uiFont, titleFont, disp, tNow);

        const float cx = disp.x * 0.5f;
        const bool isX2 = world.isDoubleScoreActive();
        const float ov = state.overdriveBlend;

        // ====================================================================
        // 1A. Top-Left Floating Ruby Hearts + Next 100-Kill Crystal Gauge (Frameless!)
        // ====================================================================
        {
            const int totalHearts = std::max(0, world.totalHearts());
            const int visHearts = std::clamp(totalHearts, 1, 5);
            const int overflow = std::max(0, totalHearts - 5);
            const float heartPitch = 28.0f;
            const float heartsBlockW = static_cast<float>(visHearts) * heartPitch + (overflow > 0 ? 30.0f : 0.0f);
            const float hX0 = 20.0f;
            const float hCy = 58.0f;

            // Ultra-soft shadow cushion beneath hearts so they pop cleanly over bright grass/waterfall
            drawSoftBackdrop(bgDl, {hX0 + (heartsBlockW + 96.0f) * 0.45f, hCy},
                             (heartsBlockW + 124.0f) * 0.55f, 24.0f, 0.36f);

            const float hbPeriod = (totalHearts <= 1 && world.isAlive()) ? 0.85f : 1.40f;
            const float hbPhase = std::fmod(tNow, hbPeriod);
            const float beat = 1.0f
                + 0.085f * std::exp(-std::pow((hbPhase - 0.12f) / 0.055f, 2.0f))
                + 0.055f * std::exp(-std::pow((hbPhase - 0.29f) / 0.065f, 2.0f));

            for (int i = 0; i < visHearts; ++i) {
                const ImVec2 hc{hX0 + 12.0f + static_cast<float>(i) * heartPitch, hCy};
                if (totalHearts == 0) {
                    drawRubyHeart(bgDl, hc, 11.4f, 1.0f, 0.55f, true);
                    continue;
                }

                float hScale = (i == 0) ? beat : 1.0f;
                if (state.heartGainTimer > 0.01f && i == visHearts - 1) {
                    const float prog = 1.0f - std::clamp(state.heartGainTimer / 0.70f, 0.0f, 1.0f);
                    if (prog < 0.35f) {
                        hScale = 0.25f + (1.38f - 0.25f) * easeOutCubic(prog / 0.35f);
                    } else {
                        hScale = 1.38f + (1.0f - 1.38f) * easeOutCubic((prog - 0.35f) / 0.65f);
                    }
                    const float ringR = 11.0f + prog * 28.0f;
                    bgDl->AddCircle(hc, ringR, withAlpha(kGoldBright, (1.0f - prog) * 0.92f), 24, 2.2f * (1.0f - prog) + 0.5f);
                    for (int sp = 0; sp < 6; ++sp) {
                        const float ang = static_cast<float>(sp) * 1.0471975f + 0.26f;
                        const float dist = 10.0f + prog * 24.0f;
                        const float sr = 3.2f * (1.0f - prog);
                        drawDiamond(bgDl, {hc.x + std::cos(ang) * dist, hc.y + std::sin(ang) * dist},
                                    sr, sr, withAlpha((sp & 1) ? kRubyBright : kGoldBright, 1.0f - prog));
                    }
                }
                // Grounded soft shadow right below each ruby heart
                bgDl->AddCircleFilled({hc.x + 1.5f, hc.y + 3.0f}, 11.5f * hScale, IM_COL32(4, 6, 12, 115), 16);
                drawRubyHeart(bgDl, hc, 11.8f, hScale, 1.0f, false);
            }

            // Shattering ruby shard particles when a Heart was consumed by Revive!
            if (state.heartBreakTimer > 0.01f) {
                const float prog = 1.0f - std::clamp(state.heartBreakTimer / 0.65f, 0.0f, 1.0f);
                const ImVec2 bc{hX0 + 12.0f + static_cast<float>(state.brokenHeartSlot) * heartPitch, hCy};
                if (prog < 0.16f) {
                    bgDl->AddCircleFilled(bc, 16.0f * (1.0f - prog / 0.16f), withAlpha(kRubySpec, 0.85f), 16);
                }
                const ImVec2 dirs[4] = {{-18.0f, -14.0f}, {16.0f, -12.0f}, {-12.0f, 10.0f}, {15.0f, 8.0f}};
                for (int s = 0; s < 4; ++s) {
                    const ImVec2 sc{bc.x + dirs[s].x * prog, bc.y + dirs[s].y * prog + 38.0f * prog * prog};
                    const float sz = 4.6f * (1.0f - prog * 0.6f);
                    drawDiamond(bgDl, sc, sz, sz * 0.8f, withAlpha((s & 1) ? kRubyBright : kRubyCore, 1.0f - prog));
                }
            }

            if (overflow > 0) {
                char ovBuf[12];
                std::snprintf(ovBuf, sizeof(ovBuf), "+%d", overflow);
                drawOutlinedText(bgDl, titleFont, 15.0f,
                                 {hX0 + 6.0f + static_cast<float>(visHearts) * heartPitch, hCy - 8.5f},
                                 kGoldBright, ovBuf);
            }

            // Next-100-Kills mini crystal heart + slim frameless progress bar (includes Treasure heart bonus!)
            const float gX = hX0 + heartsBlockW + 10.0f;
            const std::uint32_t interval = std::max<std::uint32_t>(1u, cfg.heartKillsInterval);
            const std::uint32_t modKills = world.heartProgressMod();
            const float heartFrac = world.heartPickup().active ? 1.0f : (static_cast<float>(modKills) / static_cast<float>(interval));
            const ImVec2 miniC{gX + 8.0f, hCy};
            const float miniPulse = world.heartPickup().active ? (1.0f + 0.15f * std::sin(tNow * 10.0f)) : 1.0f;
            drawRubyHeart(bgDl, miniC, 7.2f, miniPulse, 0.88f, true);
            if (heartFrac > 0.01f) {
                const float clipTop = miniC.y + 8.0f - 16.0f * heartFrac;
                bgDl->PushClipRect({miniC.x - 10.0f, clipTop}, {miniC.x + 10.0f, miniC.y + 10.0f}, true);
                drawRubyHeart(bgDl, miniC, 7.2f, miniPulse, 1.0f, false);
                bgDl->PopClipRect();
            }

            const float tx = gX + 21.0f;
            const float barW = 68.0f;
            if (world.heartPickup().active) {
                const ImU32 alertCol = lerpColor(kGoldBright, kRubyBright, 0.5f + 0.5f * std::sin(tNow * 11.0f));
                drawOutlinedText(bgDl, uiFont, 12.5f, {tx, hCy - 13.0f}, alertCol, "¡EN ARENA!");
                const ImVec2 bMin{tx, hCy + 4.0f};
                const ImVec2 bMax{tx + barW, bMin.y + 4.5f};
                bgDl->AddRectFilled({bMin.x - 1.0f, bMin.y - 1.0f}, {bMax.x + 1.0f, bMax.y + 1.0f}, IM_COL32(4, 8, 14, 175), 2.5f);
                bgDl->AddRectFilledMultiColor(bMin, bMax, kRubyCore, kGoldBright, kGoldBright, kRubyCore);
            } else {
                char numBuf[16], denBuf[16];
                std::snprintf(numBuf, sizeof(numBuf), "%u", modKills);
                std::snprintf(denBuf, sizeof(denBuf), "/%u", interval);
                const ImVec2 nsz = uiFont->CalcTextSizeA(12.5f, FLT_MAX, 0.0f, numBuf);
                drawOutlinedText(bgDl, uiFont, 12.5f, {tx, hCy - 13.0f}, kTextIvory, numBuf);
                drawOutlinedText(bgDl, uiFont, 11.5f, {tx + nsz.x + 1.0f, hCy - 12.0f}, kTextSlate, denBuf);

                const ImVec2 bMin{tx, hCy + 4.5f};
                const ImVec2 bMax{tx + barW, bMin.y + 4.0f};
                bgDl->AddRectFilled(bMin, bMax, IM_COL32(6, 12, 20, 165), 2.0f);
                const float fillW = barW * heartFrac;
                if (fillW > 1.0f) {
                    bgDl->AddRectFilledMultiColor(bMin, {bMin.x + fillW, bMax.y}, kRubyDeep, kRubyBright, kRubyBright, kRubyDeep);
                    bgDl->AddRectFilled({bMin.x + fillW - 1.5f, bMin.y}, {bMin.x + fillW, bMax.y}, kGoldBright);
                }
            }

            // Whisper Boss milestone indicator under Hearts (5 Hearts summons the Boss!)
            if (!world.isBossActive() && totalHearts < cfg.bossTriggerHearts) {
                char bossHint[64];
                std::snprintf(bossHint, sizeof(bossHint), "JEFE EN %d/%d CORAZONES", totalHearts, cfg.bossTriggerHearts);
                drawOutlinedText(bgDl, uiFont, 11.0f, {hX0, hCy + 16.0f}, IM_COL32(236, 202, 128, 205), bossHint);
            }
        }

        // ====================================================================
        // 1B. Top-Center Floating Score + Integrated Frameless Q Streak Bar
        // ====================================================================
        {
            // Soft radial vignette directly behind floating score & streak (zero hard box or frame!)
            drawSoftBackdrop(bgDl, {cx, 54.0f}, 215.0f, 52.0f, 0.42f);

            // Hero score digits floating directly over the glade!
            char scoreBuf[32];
            std::snprintf(scoreBuf, sizeof(scoreBuf), "%u", world.score());
            const float popT = std::clamp(state.scorePopTimer / 0.24f, 0.0f, 1.0f);
            const float popScale = 1.0f + 0.18f * easeOutCubic(popT);
            const float scorePx = 44.0f * popScale;
            const ImVec2 sSz = titleFont->CalcTextSizeA(scorePx, FLT_MAX, 0.0f, scoreBuf);
            const ImVec2 sPos{cx - sSz.x * 0.5f, 8.0f + (44.0f - sSz.y) * 0.5f};

            // Warm subtle aura behind score digits when x2 Overdrive is roaring!
            if (ov > 0.05f) {
                const float pulse = 0.72f + 0.28f * std::sin(tNow * 6.5f);
                bgDl->AddCircleFilled({cx, 31.0f}, 36.0f, withAlpha(kAmberFire, 0.14f * ov * pulse), 24);
            }
            drawOutlinedText(bgDl, titleFont, scorePx, sPos, isX2 ? IM_COL32(255, 240, 174, 255) : kTextIvory, scoreBuf);

            // Floating coalesced +1 / +2 / +16 score pips
            for (const auto& pip : state.scorePips) {
                if (!pip.active) continue;
                const float pr = std::clamp(pip.age / 0.65f, 0.0f, 1.0f);
                const float alpha = (pr < 0.45f) ? 1.0f : (1.0f - (pr - 0.45f) / 0.55f);
                char pBuf[16];
                std::snprintf(pBuf, sizeof(pBuf), "+%d", pip.delta);
                const bool dbl = (pip.delta >= 2);
                ImFont* pFont = dbl ? titleFont : uiFont;
                const float pPx = dbl ? 18.0f : 15.0f;
                const ImVec2 pPos{cx + sSz.x * 0.5f + 12.0f + pip.jitterX, 22.0f - 24.0f * pr};
                drawOutlinedText(bgDl, pFont, pPx, pPos, dbl ? kSolarGold : IM_COL32(184, 242, 255, 255), pBuf, alpha);
                if (dbl) {
                    drawDiamond(bgDl, {pPos.x - 5.5f, pPos.y + 9.0f}, 2.8f, 2.8f, withAlpha(kGoldBright, alpha));
                }
            }

            // Compact meta strip floating cleanly under the digits
            char timeBuf[24];
            formatDuration(world.survivalTime(), timeBuf, sizeof(timeBuf));
            const char* aliasShown = state.activeAlias.empty() ? "Jugador" : state.activeAlias.c_str();
            const char* diffTxt = game::difficultyLabel(world.difficulty());

            char bestPart[32] = "";
            if (world.bestScore() > 0u) {
                std::snprintf(bestPart, sizeof(bestPart), " · MEJOR %u", world.bestScore());
            }
            const float mPx = 12.5f;
            const std::string sAlias = aliasShown;
            const std::string sMode  = world.isElectroCoop() ? " · CORTOCIRCUITO" : "";
            const std::string sMid   = std::string(" · ") + timeBuf + " · ";
            const std::string sDiff  = diffTxt;
            const std::string sBest  = bestPart;
            const float w1 = uiFont->CalcTextSizeA(mPx, FLT_MAX, 0.0f, sAlias.c_str()).x;
            const float wM = sMode.empty() ? 0.0f : uiFont->CalcTextSizeA(mPx, FLT_MAX, 0.0f, sMode.c_str()).x;
            const float w2 = uiFont->CalcTextSizeA(mPx, FLT_MAX, 0.0f, sMid.c_str()).x;
            const float w3 = uiFont->CalcTextSizeA(mPx, FLT_MAX, 0.0f, sDiff.c_str()).x;
            const float w4 = uiFont->CalcTextSizeA(mPx, FLT_MAX, 0.0f, sBest.c_str()).x;
            float mx = cx - (w1 + wM + w2 + w3 + w4) * 0.5f;
            const float my = 52.0f;
            drawOutlinedText(bgDl, uiFont, mPx, {mx, my}, kGoldBright, sAlias.c_str()); mx += w1;
            if (!sMode.empty()) {
                drawOutlinedText(bgDl, uiFont, mPx, {mx, my}, kTealBright, sMode.c_str()); mx += wM;
            }
            drawOutlinedText(bgDl, uiFont, mPx, {mx, my}, kTextIvory,  sMid.c_str());   mx += w2;
            drawOutlinedText(bgDl, uiFont, mPx, {mx, my}, difficultyColorU32(world.difficulty()), sDiff.c_str()); mx += w3;
            if (!sBest.empty()) {
                drawOutlinedText(bgDl, uiFont, mPx, {mx, my}, kGoldAntique, sBest.c_str());
            }

            // Frameless Q Skillshot Streak Meter floating cleanly right below meta strip!
            const std::uint32_t streak = world.skillshotStreak();
            const std::uint32_t thresh = std::max<std::uint32_t>(1u, cfg.skillshotStreakThreshold);
            const float barW = 286.0f + 18.0f * ov;
            const float shakeDx = (state.streakBreakTimer > 0.001f)
                ? std::sin(state.streakBreakTimer * 52.0f) * 6.0f * (state.streakBreakTimer / 0.65f)
                : 0.0f;
            const float sLeft = cx - barW * 0.5f + shakeDx;
            const float sRight = sLeft + barW;
            const float sCy = 78.0f;
            const float breakFrac = std::clamp(state.streakBreakTimer / 0.65f, 0.0f, 1.0f);

            // Left: Q diamond pip + streak counter
            const float hitPop = 1.0f + 0.14f * easeOutCubic(std::clamp(state.streakHitTimer / 0.22f, 0.0f, 1.0f));
            drawDiamond(bgDl, {sLeft + 8.0f, sCy}, 5.2f * hitPop, 5.2f * hitPop, IM_COL32(6, 10, 16, 210));
            drawDiamond(bgDl, {sLeft + 8.0f, sCy}, 4.2f * hitPop, 4.2f * hitPop, isX2 ? kSolarGold : kAmberFire);
            drawDiamond(bgDl, {sLeft + 8.0f, sCy}, 1.8f, 1.8f, kTextIvory);

            if (isX2) {
                char qBuf[24];
                std::snprintf(qBuf, sizeof(qBuf), "Q %u", streak);
                const float qPx = 15.0f * hitPop;
                const ImVec2 qSz = titleFont->CalcTextSizeA(qPx, FLT_MAX, 0.0f, qBuf);
                drawOutlinedText(bgDl, titleFont, qPx, {sLeft + 18.0f, sCy - qSz.y * 0.5f}, kSolarGold, qBuf);
            } else {
                char nBuf[16], dBuf[16];
                std::snprintf(nBuf, sizeof(nBuf), "Q %u", streak);
                std::snprintf(dBuf, sizeof(dBuf), "/%u", thresh);
                const ImVec2 nSz = uiFont->CalcTextSizeA(13.0f, FLT_MAX, 0.0f, nBuf);
                drawOutlinedText(bgDl, uiFont, 13.0f, {sLeft + 18.0f, sCy - nSz.y * 0.5f}, kTextIvory, nBuf);
                drawOutlinedText(bgDl, uiFont, 11.5f, {sLeft + 18.0f + nSz.x + 1.0f, sCy - nSz.y * 0.5f + 1.0f}, kTextSlate, dBuf);
            }

            // Center: 5 Floating Energy Segments (no enclosing box!)
            const float trackX = sLeft + 74.0f;
            const float trackW = barW - 122.0f;
            const float trackH = 7.5f + 2.0f * ov;
            const float trackY = sCy - trackH * 0.5f;

            if (breakFrac > 0.05f) {
                bgDl->AddRectFilled({trackX, trackY}, {trackX + trackW, trackY + trackH},
                                    withAlpha(IM_COL32(130, 24, 34, 210), breakFrac), 3.0f);
                const char* brTxt = "RACHA ROTA";
                const ImVec2 bSz = uiFont->CalcTextSizeA(13.0f, FLT_MAX, 0.0f, brTxt);
                drawOutlinedText(bgDl, uiFont, 13.0f, {trackX + (trackW - bSz.x) * 0.5f, sCy - bSz.y * 0.5f},
                                 IM_COL32(255, 168, 176, 255), brTxt, std::min(1.0f, breakFrac * 1.6f));
            } else if (isX2) {
                // Molten-gold floating energy bar + sweep sheen + rising diamond ember pips
                bgDl->AddRectFilled({trackX - 1.5f, trackY - 1.5f}, {trackX + trackW + 1.5f, trackY + trackH + 1.5f},
                                    IM_COL32(4, 8, 14, 185), 3.5f);
                bgDl->AddRectFilledMultiColor(
                    {trackX, trackY}, {trackX + trackW, trackY + trackH},
                    IM_COL32(255, 120, 24, 255), kSolarGold, kSolarGold, IM_COL32(255, 120, 24, 255)
                );
                const float sweepU = std::fmod(tNow * 0.90f, 1.40f) - 0.20f;
                const float sx0 = trackX + sweepU * trackW;
                bgDl->PushClipRect({trackX, trackY}, {trackX + trackW, trackY + trackH}, true);
                ImVec2 sheen[4] = {
                    {sx0 - 10.0f, trackY + trackH}, {sx0 + 6.0f, trackY + trackH},
                    {sx0 + 18.0f, trackY},          {sx0 + 2.0f, trackY}
                };
                bgDl->AddConvexPolyFilled(sheen, 4, IM_COL32(255, 252, 220, 180));
                bgDl->PopClipRect();

                for (int e = 0; e < 5; ++e) {
                    const float ep = std::fmod(tNow * 1.30f + static_cast<float>(e) * 0.21f, 1.0f);
                    const float ex = trackX + trackW * (0.12f + 0.19f * static_cast<float>(e)) + std::sin(ep * 6.0f + static_cast<float>(e)) * 3.0f;
                    const float ey = trackY - 2.0f - ep * 12.0f;
                    const float er = 2.6f * (1.0f - ep);
                    drawDiamond(bgDl, {ex, ey}, er, er * 1.2f, withAlpha((e & 1) ? kGoldBright : kAmberFire, 1.0f - ep));
                }
            } else {
                constexpr int kSegs = 5;
                const float segGap = 4.0f;
                const float segW = (trackW - segGap * (kSegs - 1)) / static_cast<float>(kSegs);
                const float perSeg = static_cast<float>(thresh) / static_cast<float>(kSegs);

                for (int seg = 0; seg < kSegs; ++seg) {
                    const ImVec2 segMin{trackX + static_cast<float>(seg) * (segW + segGap), trackY};
                    const ImVec2 segMax{segMin.x + segW, trackY + trackH};
                    // Subtle dark shadow backing per segment (no big container!)
                    bgDl->AddRectFilled({segMin.x - 1.0f, segMin.y - 1.0f}, {segMax.x + 1.0f, segMax.y + 1.0f},
                                        IM_COL32(5, 10, 16, 155), 2.5f);

                    const float segFill = std::clamp((static_cast<float>(streak) - static_cast<float>(seg) * perSeg) / perSeg, 0.0f, 1.0f);
                    if (segFill > 0.001f) {
                        ImU32 cL = IM_COL32(38, 184, 204, 255);
                        ImU32 cR = IM_COL32(72, 228, 238, 255);
                        if (seg == 2 || seg == 3) {
                            cL = IM_COL32(60, 200, 196, 255);
                            cR = IM_COL32(255, 176, 56, 255);
                        } else if (seg == 4) {
                            cL = kAmberFire;
                            cR = IM_COL32(255, 224, 102, 255);
                        }
                        const float fw = segW * segFill;
                        bgDl->AddRectFilledMultiColor(segMin, {segMin.x + fw, segMax.y}, cL, cR, cR, cL);
                        if (segFill < 0.999f) {
                            bgDl->AddRectFilled({segMin.x + fw - 1.5f, segMin.y}, {segMin.x + fw, segMax.y}, kGoldBright);
                        }
                    }
                }
            }

            // Right: Floating multiplier seal ("1x" subtle text -> glowing golden-fire "x2" emblem!)
            if (isX2) {
                const float pulse = 0.5f + 0.5f * std::sin(tNow * 14.0f);
                const ImVec2 xC{sRight - 18.0f, sCy};
                bgDl->AddCircleFilled(xC, 15.0f + 2.5f * pulse, withAlpha(kAmberFire, 0.30f + 0.22f * pulse), 20);
                bgDl->AddCircleFilled(xC, 12.0f, kSolarGold, 20);
                bgDl->AddCircle(xC, 12.0f, kGoldBright, 20, 1.4f);
                const ImVec2 xSz = titleFont->CalcTextSizeA(14.0f, FLT_MAX, 0.0f, "x2");
                bgDl->AddText(titleFont, 14.0f, {xC.x - xSz.x * 0.5f, xC.y - xSz.y * 0.5f}, IM_COL32(18, 10, 4, 255), "x2");
            } else {
                const ImVec2 xSz = uiFont->CalcTextSizeA(13.0f, FLT_MAX, 0.0f, "1x");
                drawOutlinedText(bgDl, uiFont, 13.0f, {sRight - 30.0f, sCy - xSz.y * 0.5f}, kTextSlate, "1x");
            }
        }

        // ====================================================================
        // 1B2. Epic Boss Health Bar + 300 HP Castigo Execute Threshold & World Tag!
        // ====================================================================
        if (world.isBossActive()) {
            const auto& b = world.boss();
            const bool isElecBoss = (b.kind == game::BossKind::VoltMechaRooster);
            const bool execRdy = b.executeReady && b.hp > 0.5f;
            const bool inCastigoRange = world.isPlayerInCastigoRange();
            const float hpFrac = std::clamp(b.hp / std::max(1.0f, b.maxHp), 0.0f, 1.0f);
            const float dispFrac = std::clamp(b.displayHp / std::max(1.0f, b.maxHp), 0.0f, 1.0f);
            const float execFrac = std::clamp(cfg.castigoExecuteHp / std::max(1.0f, b.maxHp), 0.05f, 0.50f);

            const float bw = std::clamp(disp.x * 0.40f, 380.0f, 520.0f);
            const float bh = 18.0f;
            const float bx = cx - bw * 0.5f;
            const float by = 114.0f;

            drawSoftBackdrop(bgDl, {cx, by + 8.0f}, bw * 0.62f, 34.0f, 0.58f);

            // Boss Name & Title above the bar
            char bossHdr[96];
            std::snprintf(bossHdr, sizeof(bossHdr), "%s · %s", game::bossName(b.kind), game::bossSubtitle(b.kind));
            const ImVec2 hsz = titleFont->CalcTextSizeA(15.5f, FLT_MAX, 0.0f, bossHdr);
            const ImU32 nameCol = execRdy
                ? lerpColor(kSolarGold, kTextIvory, 0.5f + 0.5f * std::sin(tNow * 14.0f))
                : (isElecBoss ? kTealBright : kGoldBright);
            drawOutlinedText(bgDl, titleFont, 15.5f, {cx - hsz.x * 0.5f, by - 19.0f}, nameCol, bossHdr);

            // Chamfered dark-glass health bar trough
            const ImVec2 barMin{bx, by};
            const ImVec2 barMax{bx + bw, by + bh};
            const ImU32 rimCol = execRdy
                ? (inCastigoRange ? kGoldBright : kAmberFire)
                : (isElecBoss ? kTealArcane : kRubyBright);
            drawChamferPanel(bgDl, {barMin.x - 2.0f, barMin.y - 2.0f}, {barMax.x + 2.0f, barMax.y + 2.0f},
                             5.0f, IM_COL32(16, 20, 30, 235), IM_COL32(6, 10, 16, 240), rimCol, execRdy ? 2.0f : 1.4f, true);

            // Smooth trailing catchup damage bar
            if (dispFrac > hpFrac + 0.002f) {
                bgDl->AddRectFilled(barMin, {bx + bw * dispFrac, barMax.y}, IM_COL32(255, 238, 196, 195), 2.0f);
            }

            // Primary HP Fill (distinct mode palette; pulses blazing gold when <= 300 HP!)
            if (hpFrac > 0.001f) {
                const ImU32 fillL = execRdy
                    ? lerpColor(kAmberFire, kSolarGold, 0.5f + 0.5f * std::sin(tNow * 16.0f))
                    : (isElecBoss ? IM_COL32(18, 148, 230, 255) : IM_COL32(178, 22, 42, 255));
                const ImU32 fillR = execRdy
                    ? kGoldBright
                    : (isElecBoss ? IM_COL32(72, 238, 255, 255) : IM_COL32(255, 118, 34, 255));
                bgDl->AddRectFilledMultiColor(barMin, {bx + bw * hpFrac, barMax.y}, fillL, fillR, fillR, fillL);
            }

            // Crisp 300 HP Castigo Execute Threshold Marker on the bar!
            const float notchX = bx + bw * execFrac;
            if (!execRdy && hpFrac > execFrac) {
                // Subtle golden tint over the leftmost 300 HP execute zone
                bgDl->AddRectFilled(barMin, {notchX, barMax.y}, IM_COL32(255, 214, 68, 52), 1.0f);
            }
            bgDl->AddLine({notchX, barMin.y - 3.0f}, {notchX, barMax.y + 3.0f}, kGoldBright, 2.2f);
            drawDiamond(bgDl, {notchX, barMin.y - 3.0f}, 3.6f, 3.6f, kSolarGold);

            // Numeric HP readout centered inside the health bar
            char hpBuf[64];
            if (execRdy) {
                std::snprintf(hpBuf, sizeof(hpBuf), "%.0f / %.0f  [CASTIGO]", std::ceil(b.hp), b.maxHp);
            } else {
                std::snprintf(hpBuf, sizeof(hpBuf), "%.0f / %.0f", std::ceil(b.hp), b.maxHp);
            }
            const ImVec2 hpSz = uiFont->CalcTextSizeA(12.5f, FLT_MAX, 0.0f, hpBuf);
            drawOutlinedText(bgDl, uiFont, 12.5f, {cx - hpSz.x * 0.5f, by + (bh - hpSz.y) * 0.5f}, kTextIvory, hpBuf);

            // Clear status cue directly under the Boss HP bar
            if (execRdy) {
                const std::string fKey = core::KeyBindings::keyName(settings.keys.castF);
                char execMsg[128];
                if (inCastigoRange) {
                    std::snprintf(execMsg, sizeof(execMsg), "¡EN RANGO! PULSA [%s] CASTIGO (300 DAÑO VERDADERO)", fKey.c_str());
                } else {
                    std::snprintf(execMsg, sizeof(execMsg), "300 HP · ACÉRCATE AL CÍRCULO Y PULSA [%s] CASTIGO", fKey.c_str());
                }
                const ImVec2 emSz = titleFont->CalcTextSizeA(13.0f, FLT_MAX, 0.0f, execMsg);
                const ImU32 emCol = inCastigoRange
                    ? lerpColor(kGoldBright, kTextIvory, 0.5f + 0.5f * std::sin(tNow * 18.0f))
                    : kAmberFire;
                drawOutlinedText(bgDl, titleFont, 13.0f, {cx - emSz.x * 0.5f, by + bh + 4.0f}, emCol, execMsg);

                // Floating World-Space Execute Tag right above the Boss's head (clamped clear of top HUD!)
                if (!state.showMainMenu) {
                    const auto bTop = engine.arenaToScreen(b.pos, 92.0f, cfg.width, cfg.height);
                    const float bob = std::sin(tNow * 11.0f) * 4.5f;
                    const float safeY = std::max(bTop.y, by + bh + 44.0f);
                    char wTag[64];
                    std::snprintf(wTag, sizeof(wTag), inCastigoRange ? "CASTIGO [%s]!" : "300 HP · [%s]", fKey.c_str());
                    const ImVec2 wSz = titleFont->CalcTextSizeA(14.5f, FLT_MAX, 0.0f, wTag);
                    drawSoftBackdrop(bgDl, {bTop.x, safeY - 8.0f + bob}, wSz.x * 0.58f + 12.0f, 12.0f, 0.56f);
                    drawOutlinedText(bgDl, titleFont, 14.5f, {bTop.x - wSz.x * 0.5f, safeY - 16.0f + bob}, emCol, wTag);
                }
            } else {
                const char* subLabel = "300";
                const ImVec2 s300 = uiFont->CalcTextSizeA(10.5f, FLT_MAX, 0.0f, subLabel);
                drawOutlinedText(bgDl, uiFont, 10.5f, {notchX - s300.x * 0.5f, by + bh + 3.0f}, kGoldAntique, subLabel);
            }
        }

        // ====================================================================
        // 1C. Floating Game Callout (Frameless Feathered Shadow + Filigree Accent)
        // ====================================================================
        if (state.activeCallout.kind != CalloutKind::None && !state.showMainMenu) {
            const auto& co = state.activeCallout;
            const float dur = std::max(0.45f, co.duration);
            const float t = co.age;

            float alpha = 1.0f;
            float yOff = 0.0f;
            float wingFrac = 1.0f;
            float titleScale = 1.0f;
            if (t < 0.24f) {
                const float ep = easeOutCubic(t / 0.24f);
                alpha = ep;
                yOff = (1.0f - ep) * 16.0f;
                wingFrac = ep;
                titleScale = 0.90f + 0.10f * ep;
            } else if (t > dur - 0.40f) {
                const float qp = easeInQuad((t - (dur - 0.40f)) / 0.40f);
                alpha = 1.0f - qp;
                yOff = -10.0f * qp;
            }

            ImU32 titleCol = kSolarGold;
            ImU32 subCol   = IM_COL32(255, 224, 168, 255);
            ImU32 ruleCol  = kGoldAntique;
            bool flankHearts = false;
            switch (co.kind) {
                case CalloutKind::Overdrive25:
                    titleCol = kSolarGold; subCol = IM_COL32(255, 224, 168, 255); ruleCol = kSolarGold; break;
                case CalloutKind::HeartSpawned:
                    titleCol = kRubyBright; subCol = IM_COL32(255, 206, 220, 255); ruleCol = kRubyCore; flankHearts = true; break;
                case CalloutKind::HeartCollected:
                    titleCol = kGoldBright; subCol = IM_COL32(255, 178, 200, 255); ruleCol = kGoldAntique; flankHearts = true; break;
                case CalloutKind::HeartRevive:
                    titleCol = kTealBright; subCol = IM_COL32(255, 236, 170, 255); ruleCol = kTealArcane; break;
                case CalloutKind::StreakBroken:
                    titleCol = IM_COL32(255, 146, 154, 255); subCol = IM_COL32(210, 194, 200, 240); ruleCol = kAshBreak; break;
                case CalloutKind::PickupGrabbed:
                    titleCol = groupPrimaryColor(co.group);
                    subCol   = groupSecondaryColor(co.group);
                    ruleCol  = groupPrimaryColor(co.group);
                    break;
                case CalloutKind::CastigoHint:
                    titleCol = kAmberFire; subCol = kGoldBright; ruleCol = kAmberFire; break;
                case CalloutKind::BossAlert:
                    titleCol = (co.group == game::PickupGroup::Control) ? kTealBright : kRubyBright;
                    subCol   = kGoldBright;
                    ruleCol  = titleCol;
                    break;
                case CalloutKind::BossExecute:
                case CalloutKind::BossVictory:
                    titleCol = kSolarGold; subCol = kTextIvory; ruleCol = kGoldBright; break;
                case CalloutKind::None:
                    break;
            }

            const float tPx = 22.0f * titleScale;
            const ImVec2 tSz = titleFont->CalcTextSizeA(tPx, FLT_MAX, 0.0f, co.title.c_str());
            const ImVec2 sSz = uiFont->CalcTextSizeA(12.5f, FLT_MAX, 0.0f, co.sub.c_str());
            const float halfW = std::clamp(std::max(tSz.x, sSz.x) * 0.5f + 56.0f, 165.0f, 305.0f);
            const float topY = (world.isBossActive() ? 162.0f : 104.0f) + yOff;

            // Pure soft diffused glow/shadow behind text (zero boxy ribbon!)
            drawSoftBackdrop(bgDl, {cx, topY + 22.0f}, halfW * 1.05f, 28.0f, 0.44f * alpha);

            // Delicate fading bottom hairline accent
            drawFiligreeRule(bgDl, cx, topY + 45.0f, halfW * 0.62f * wingFrac, ruleCol, alpha * 0.78f);

            const float ornamentX = tSz.x * 0.5f + 16.0f;
            if (flankHearts) {
                drawRubyHeart(bgDl, {cx - ornamentX, topY + 14.0f}, 6.4f, 1.0f, alpha, false);
                drawRubyHeart(bgDl, {cx + ornamentX, topY + 14.0f}, 6.4f, 1.0f, alpha, false);
            } else {
                drawDiamond(bgDl, {cx - ornamentX, topY + 14.0f}, 4.4f, 4.4f, withAlpha(ruleCol, alpha));
                drawDiamond(bgDl, {cx + ornamentX, topY + 14.0f}, 4.4f, 4.4f, withAlpha(ruleCol, alpha));
            }

            drawOutlinedText(bgDl, titleFont, tPx, {cx - tSz.x * 0.5f, topY + 2.0f}, titleCol, co.title.c_str(), alpha);
            drawOutlinedText(bgDl, uiFont, 12.5f, {cx - sSz.x * 0.5f, topY + 27.0f}, subCol, co.sub.c_str(), alpha);
        }

        // ====================================================================
        // 1D. Screen-Space Heart Locator (Clean Floating Tag + Orbit Compass)
        // ====================================================================
        if (world.heartPickup().active && !state.showMainMenu) {
            const float bobPx = std::sin(tNow * 6.5f) * 6.0f;
            const auto hTop = engine.arenaToScreen(world.heartPickup().pos, 34.0f, cfg.width, cfg.height);
            const auto hBase = engine.arenaToScreen(world.heartPickup().pos, 6.0f, cfg.width, cfg.height);

            const float cyc = std::fmod(tNow * 1.15f, 1.0f);
            const float ringR = 22.0f + cyc * 32.0f;
            const int ringA = static_cast<int>((1.0f - cyc) * 235.0f);
            bgDl->AddCircle({hBase.x, hBase.y}, ringR + 1.5f, IM_COL32(8, 4, 12, ringA), 32, 4.0f);
            bgDl->AddCircle({hBase.x, hBase.y}, ringR,        IM_COL32(255, 36, 92, ringA), 32, 2.2f);

            const char* tag = "VIDA EXTRA";
            const ImVec2 tsz = uiFont->CalcTextSizeA(13.5f, FLT_MAX, 0.0f, tag);
            const ImVec2 badgeC{hTop.x, hTop.y - 26.0f + bobPx};
            drawSoftBackdrop(bgDl, badgeC, tsz.x * 0.55f + 16.0f, 14.0f, 0.58f);
            drawOutlinedText(bgDl, uiFont, 13.5f, {badgeC.x - tsz.x * 0.5f, badgeC.y - tsz.y * 0.5f}, kGoldBright, tag);

            const ImVec2 tip{hTop.x, badgeC.y + tsz.y * 0.5f + 14.0f};
            const ImVec2 lPt{hTop.x - 8.0f, badgeC.y + tsz.y * 0.5f + 4.0f};
            const ImVec2 rPt{hTop.x + 8.0f, badgeC.y + tsz.y * 0.5f + 4.0f};
            bgDl->AddTriangleFilled({lPt.x - 2, lPt.y - 1}, {rPt.x + 2, rPt.y - 1}, {tip.x, tip.y + 2.5f}, IM_COL32(8, 4, 12, 240));
            bgDl->AddTriangleFilled(lPt, rPt, tip, kRubyCore);

            if (world.isAlive()) {
                const auto pScr = engine.arenaToScreen(p.pos, 12.0f, cfg.width, cfg.height);
                const float dx = hBase.x - pScr.x;
                const float dy = hBase.y - pScr.y;
                const float distScr = std::hypot(dx, dy);
                if (distScr > 78.0f) {
                    const float ux = dx / distScr;
                    const float uy = dy / distScr;
                    const float px = -uy;
                    const float py = ux;
                    const float orbit = 46.0f + std::sin(tNow * 8.0f) * 4.0f;
                    const ImVec2 aTip{pScr.x + ux * (orbit + 14.0f), pScr.y + uy * (orbit + 14.0f)};
                    const ImVec2 aL{pScr.x + ux * orbit + px * 8.5f, pScr.y + uy * orbit + py * 8.5f};
                    const ImVec2 aR{pScr.x + ux * orbit - px * 8.5f, pScr.y + uy * orbit - py * 8.5f};
                    bgDl->AddTriangleFilled({aTip.x + ux * 2.5f, aTip.y + uy * 2.5f},
                                            {aL.x + px * 2.0f - ux * 1.5f, aL.y + py * 2.0f - uy * 1.5f},
                                            {aR.x - px * 2.0f - ux * 1.5f, aR.y - py * 2.0f - uy * 1.5f},
                                            IM_COL32(10, 4, 14, 245));
                    bgDl->AddTriangleFilled(aTip, aL, aR, kRubyCore);
                }
            }
        }

        // ====================================================================
        // 1E. Bottom Floating Skill Medallions (Q / E / F / R) + Frameless Kills & km
        // ====================================================================
        {
            const float boxSize = std::clamp(disp.y * 0.082f, 54.0f, 68.0f);
            const float gap = 14.0f;
            const float slotsW = boxSize * 4.0f + gap * 3.0f;
            const float startX = cx - slotsW * 0.5f;
            const float slotY = disp.y - boxSize - 22.0f;

            // Soft low-profile glow/shadow cushion under bottom HUD (zero enclosing frame!)
            drawSoftBackdrop(bgDl, {cx, slotY + boxSize * 0.55f}, slotsW * 0.85f, 38.0f, 0.34f);

            // Revive Invulnerability Bar floating cleanly above skills
            if (p.invulnTimer > 0.22f) {
                const float maxBar = p.bossReviveBlink ? cfg.bossReviveInvulnDuration : 1.65f;
                const float frac = std::clamp(p.invulnTimer / std::max(0.1f, maxBar), 0.0f, 1.0f);
                const float ibW = 216.0f;
                const float ibH = 6.0f;
                const float ibY = slotY - 14.0f;
                char invBuf[64];
                if (p.bossReviveBlink) {
                    std::snprintf(invBuf, sizeof(invBuf), "ZONA SEGURA · INVULNERABLE %.1fs", p.invulnTimer);
                } else {
                    std::snprintf(invBuf, sizeof(invBuf), "INVULNERABLE %.1fs", p.invulnTimer);
                }
                const ImVec2 isz = uiFont->CalcTextSizeA(12.5f, FLT_MAX, 0.0f, invBuf);
                const ImU32 invCol = (p.bossReviveBlink && std::sin(tNow * 32.0f) > 0.0f) ? kGoldBright : kTealBright;
                drawOutlinedText(bgDl, uiFont, 12.5f, {cx - isz.x * 0.5f, ibY - 16.0f}, invCol, invBuf);
                bgDl->AddRectFilled({cx - ibW * 0.5f, ibY}, {cx + ibW * 0.5f, ibY + ibH}, IM_COL32(6, 12, 20, 175), 3.0f);
                bgDl->AddRectFilledMultiColor({cx - ibW * 0.5f, ibY}, {cx - ibW * 0.5f + ibW * frac, ibY + ibH},
                                              kTealArcane, invCol, invCol, kTealArcane);
            }

            // 4 Floating Circular Medallions directly over terrain (F transforms into CASTIGO during Boss!)
            const bool electroMode = world.isElectroCoop();
            drawSkillSlot(bgDl, {startX, slotY}, boxSize, core::KeyBindings::keyName(settings.keys.castQ),
                          p.qCooldownLeft, world.activeQCooldownMax(), 0, state.slotReadyFlash[0], electroMode);
            drawSkillSlot(bgDl, {startX + (boxSize + gap), slotY}, boxSize, core::KeyBindings::keyName(settings.keys.castE),
                          p.eCooldownLeft, cfg.eCooldown, 1, state.slotReadyFlash[1], electroMode);
            if (world.isCastigoActive()) {
                drawCastigoSlot(bgDl, {startX + (boxSize + gap) * 2.0f, slotY}, boxSize,
                                core::KeyBindings::keyName(settings.keys.castF),
                                world.boss().executeReady, world.isPlayerInCastigoRange(),
                                world.boss().castigoDenyFlash, tNow);
            } else {
                drawSkillSlot(bgDl, {startX + (boxSize + gap) * 2.0f, slotY}, boxSize, core::KeyBindings::keyName(settings.keys.castF),
                              p.fCooldownLeft, cfg.fCooldown, 2, state.slotReadyFlash[2], electroMode);
            }
            drawSkillSlot(bgDl, {startX + (boxSize + gap) * 3.0f, slotY}, boxSize, core::KeyBindings::keyName(settings.keys.castR),
                          p.rCooldownLeft, world.activeRCooldownMax(), 3, state.slotReadyFlash[3], electroMode);

            // Compact Floating Active Buff Pills cleanly centered above Q/E/F/R (shared in both modes!)
            {
                struct BuffPill { const char* lbl; float secs; ImU32 col; };
                std::vector<BuffPill> pills;
                const auto& b = world.activeBuffs();
                if (b.slowMinionsTimer > 0.05f)    pills.push_back({"ESCARCHA",  b.slowMinionsTimer,    pickupPrimaryColor(game::PickupKind::SlowMinions)});
                if (b.bounceQTimer > 0.05f)        pills.push_back({"Q REBOTE",  b.bounceQTimer,        pickupPrimaryColor(game::PickupKind::BounceQ)});
                if (b.rapidQTimer > 0.05f)         pills.push_back({"FRENESI Q", b.rapidQTimer,         pickupPrimaryColor(game::PickupKind::RapidQ)});
                if (b.tripleQTimer > 0.05f)        pills.push_back({"TRIPLE Q",  b.tripleQTimer,        pickupPrimaryColor(game::PickupKind::TripleQ)});
                if (b.hasShield)                   pills.push_back({"ESCUDO",    b.shieldTimer,         pickupPrimaryColor(game::PickupKind::ArcaneShield)});
                if (b.speedHasteTimer > 0.05f)     pills.push_back({"PRISA",     b.speedHasteTimer,     pickupPrimaryColor(game::PickupKind::SpeedHaste)});
                if (b.explosiveKillsTimer > 0.05f) pills.push_back({"EXPLOSIVO", b.explosiveKillsTimer, pickupPrimaryColor(game::PickupKind::ExplosiveKills)});

                if (!pills.empty()) {
                    const float pillH = 21.0f;
                    const float pillGap = 7.0f;
                    const float pillY = slotY - (p.invulnTimer > 0.22f ? 48.0f : 30.0f);
                    float totalW = 0.0f;
                    std::vector<std::string> texts;
                    std::vector<float> widths;
                    for (const auto& bp : pills) {
                        char buf[36];
                        std::snprintf(buf, sizeof(buf), "%s %.1fs", bp.lbl, bp.secs);
                        texts.emplace_back(buf);
                        const float w = uiFont->CalcTextSizeA(12.0f, FLT_MAX, 0.0f, buf).x + 16.0f;
                        widths.push_back(w);
                        totalW += w;
                    }
                    totalW += pillGap * static_cast<float>(pills.size() - 1);
                    float px = cx - totalW * 0.5f;
                    for (std::size_t i = 0; i < pills.size(); ++i) {
                        const ImVec2 pMin{px, pillY};
                        const ImVec2 pMax{px + widths[i], pillY + pillH};
                        bgDl->AddRectFilled(pMin, pMax, IM_COL32(8, 16, 26, 210), 10.0f);
                        bgDl->AddRect(pMin, pMax, withAlpha(pills[i].col, 0.85f), 10.0f, 0, 1.5f);
                        drawOutlinedText(bgDl, uiFont, 12.0f, {px + 8.0f, pillY + 3.5f}, pills[i].col, texts[i].c_str());
                        px += widths[i] + pillGap;
                    }
                }
            }

            // Left Floating Stat: Kills ("BAJAS") directly over terrain!
            {
                const float lx = startX - 96.0f;
                const float lCy = slotY + boxSize * 0.55f;
                drawTargetIcon(bgDl, {lx + 10.0f, lCy}, 6.5f, kGoldAntique);
                char kBuf[24];
                std::snprintf(kBuf, sizeof(kBuf), "%u", world.kills());
                drawOutlinedText(bgDl, titleFont, 18.0f, {lx + 24.0f, lCy - 14.0f}, kTextIvory, kBuf);
                drawOutlinedText(bgDl, uiFont, 10.5f, {lx + 24.0f, lCy + 6.0f}, kTextSlate, "BAJAS");
            }

            // Right Floating Stat: Walking Distance ("km") directly over terrain!
            {
                const float rx = startX + slotsW + 24.0f;
                const float rCy = slotY + boxSize * 0.55f;
                const bool moving = (state.moveActivitySmoothed > 0.15f);
                const ImU32 chevCol = moving ? kTealBright : IM_COL32(115, 140, 158, 220);
                drawStrideChevrons(bgDl, {rx + 8.0f, rCy}, 6.8f, chevCol);

                char kmNum[24];
                std::snprintf(kmNum, sizeof(kmNum), "%.2f", world.distanceKm());
                const ImVec2 ksz = titleFont->CalcTextSizeA(17.5f, FLT_MAX, 0.0f, kmNum);
                drawOutlinedText(bgDl, titleFont, 17.5f, {rx + 22.0f, rCy - 14.0f}, kTextIvory, kmNum);
                drawOutlinedText(bgDl, uiFont, 11.5f, {rx + 22.0f + ksz.x + 3.0f, rCy - 10.0f}, kTealBright, "km");
                drawOutlinedText(bgDl, uiFont, 10.5f, {rx + 22.0f, rCy + 5.5f}, kTextSlate, "DISTANCIA");

                // Slim floating activity indicator line under DISTANCIA
                const float actMaxW = 74.0f;
                const float actW = actMaxW * std::clamp(state.moveActivitySmoothed, 0.0f, 1.0f);
                bgDl->AddRectFilled({rx + 22.0f, rCy + 20.0f}, {rx + 22.0f + actMaxW, rCy + 22.5f}, IM_COL32(6, 12, 20, 145), 1.5f);
                if (actW > 1.0f) {
                    bgDl->AddRectFilledMultiColor({rx + 22.0f, rCy + 20.0f}, {rx + 22.0f + actW, rCy + 22.5f},
                                                  kTealArcane, kTealBright, kTealBright, kTealArcane);
                }
            }
        }

        // ====================================================================
        // 1F. Top-Right Frameless FPS / GPU Telemetry
        // ====================================================================
        {
            const auto& t = engine.gpuTimings();
            char perfChip[96];
            std::snprintf(perfChip, sizeof(perfChip), "%.0f FPS · %.1f ms", state.fpsSmoothed, t.totalGpuMs);
            const ImVec2 psz = uiFont->CalcTextSizeA(13.0f, FLT_MAX, 0.0f, perfChip);
            drawOutlinedText(bgDl, uiFont, 13.0f, {disp.x - psz.x - 16.0f, 14.0f},
                             IM_COL32(158, 244, 204, 235), perfChip);
        }
    }

    // Minimalist Frameless Top-Left Menu button while actively playing
    if (!state.showMainMenu) {
        ImGui::SetNextWindowPos({14.0f, 10.0f}, ImGuiCond_Always);
        ImGuiWindowFlags pillFlags = ImGuiWindowFlags_NoDecoration | ImGuiWindowFlags_AlwaysAutoResize |
                                     ImGuiWindowFlags_NoMove | ImGuiWindowFlags_NoSavedSettings |
                                     ImGuiWindowFlags_NoBackground;
        ImGui::PushStyleVar(ImGuiStyleVar_WindowPadding, ImVec2(0, 0));
        ImGui::PushStyleVar(ImGuiStyleVar_FrameRounding, 4.0f);
        ImGui::PushStyleVar(ImGuiStyleVar_FrameBorderSize, 0.0f);
        if (ImGui::Begin("##TopLeftMenu", nullptr, pillFlags)) {
            ImGui::PushStyleColor(ImGuiCol_Button, ImVec4(0.0f, 0.0f, 0.0f, 0.0f));
            ImGui::PushStyleColor(ImGuiCol_ButtonHovered, ImVec4(0.08f, 0.16f, 0.25f, 0.52f));
            ImGui::PushStyleColor(ImGuiCol_ButtonActive, ImVec4(0.14f, 0.26f, 0.38f, 0.75f));
            ImGui::PushStyleColor(ImGuiCol_Text, ImVec4(0.98f, 0.92f, 0.74f, 0.94f));
            if (ImGui::Button("MENÚ [ESC]", ImVec2(102.0f, 24.0f))) {
                sound.play(game::AudioCueKind::UiClick, -0.4f, 0.7f);
                state.showMainMenu = true;
                state.menuScreen = MenuScreen::Main;
                state.showGameOverLeaderboard = false;
                state.editingAlias = false;
            }
            ImGui::SameLine(0.0f, 6.0f);
            ImGui::PushStyleColor(ImGuiCol_Text, state.showSoundLab
                                  ? ImVec4(0.45f, 0.96f, 0.85f, 1.0f)
                                  : ImVec4(0.72f, 0.88f, 0.96f, 0.86f));
            if (ImGui::Button("LAB SONIDO [F2]", ImVec2(126.0f, 24.0f))) {
                sound.play(game::AudioCueKind::UiClick, -0.3f, 0.7f);
                state.showSoundLab = !state.showSoundLab;
            }
            ImGui::PopStyleColor();
            ImGui::PopStyleColor(4);
        }
        ImGui::End();
        ImGui::PopStyleVar(3);
    }

    // --- 2. Sleek Game Menu (drawn cleanly ABOVE the softly dimmed background!) ---
    if (state.showMainMenu) {
        bgDl->AddRectFilled({0.0f, 0.0f}, disp, IM_COL32(5, 10, 16, 118));

        ImGui::SetNextWindowPos({disp.x * 0.5f, disp.y * 0.50f}, ImGuiCond_Always, {0.5f, 0.5f});
        float winW = 446.0f;
        if (!state.needsInitialAlias) {
            if (state.menuScreen == MenuScreen::Settings) winW = 476.0f;
            else if (state.menuScreen == MenuScreen::Leaderboard) winW = 560.0f;
        }
        ImGui::SetNextWindowSize({winW, 0.0f}, ImGuiCond_Always);
        ImGui::SetNextWindowSizeConstraints(ImVec2(winW, 0.0f), ImVec2(winW, std::max(320.0f, disp.y - 36.0f)));
        ImGui::SetNextWindowBgAlpha(0.96f);
        ImGui::PushStyleVar(ImGuiStyleVar_WindowBorderSize, 0.0f);
        ImGuiWindowFlags menuFlags = ImGuiWindowFlags_NoTitleBar | ImGuiWindowFlags_NoResize |
                                     ImGuiWindowFlags_NoCollapse | ImGuiWindowFlags_NoMove |
                                     ImGuiWindowFlags_NoSavedSettings;

        if (ImGui::Begin("##SandshotGameMenu", nullptr, menuFlags)) {
            drawModalSanctuaryChrome();

            if (state.needsInitialAlias) {
                ImGui::Spacing();
                drawCenteredText(titleFont, 44.0f, "SANDSHOT", ImVec4(1.00f, 0.84f, 0.34f, 1.0f));
                drawCenteredText(uiFont, 14.0f, "2.5D PIXEL-VOXEL ARENA", ImVec4(0.56f, 0.78f, 0.94f, 0.92f));
                ImGui::Spacing();
                ImGui::Separator();
                ImGui::Spacing();

                drawCenteredText(uiFont, 17.0f, "INGRESA TU ALIAS", ImVec4(1.00f, 0.92f, 0.62f, 1.0f));
                drawCenteredText(uiFont, 13.0f, "Se guardará para tus próximas partidas.", ImVec4(0.70f, 0.78f, 0.86f, 0.90f));
                drawCenteredText(uiFont, 13.0f, "Podrás cambiarlo luego si juega otra persona.", ImVec4(0.70f, 0.78f, 0.86f, 0.90f));
                ImGui::Spacing();

                if (state.focusAliasInput) {
                    ImGui::SetKeyboardFocusHere();
                    state.focusAliasInput = false;
                }
                ImGui::SetNextItemWidth(-1.0f);
                const bool enterPressed = ImGui::InputTextWithHint(
                    "##StartupAlias",
                    "Tu alias (1-20 caracteres)...",
                    state.aliasDraft,
                    sizeof(state.aliasDraft),
                    ImGuiInputTextFlags_EnterReturnsTrue
                );

                if (!state.aliasError.empty()) {
                    ImGui::PushFont(uiFont, 13.0f);
                    ImGui::TextColored(ImVec4(1.0f, 0.45f, 0.35f, 1.0f), "%s", state.aliasError.c_str());
                    ImGui::PopFont();
                }

                ImGui::Spacing();
                ImGui::PushStyleColor(ImGuiCol_Button,        ImVec4(0.16f, 0.56f, 0.82f, 1.0f));
                ImGui::PushStyleColor(ImGuiCol_ButtonHovered, ImVec4(0.24f, 0.66f, 0.92f, 1.0f));
                ImGui::PushStyleColor(ImGuiCol_ButtonActive,  ImVec4(0.12f, 0.48f, 0.72f, 1.0f));
                const bool continueClicked = ImGui::Button("CONTINUAR", ImVec2(-1.0f, 46.0f));
                ImGui::PopStyleColor(3);

                if (enterPressed || continueClicked) {
                    const std::string clean = core::ScoreDb::sanitizeAlias(state.aliasDraft);
                    if (clean.empty()) {
                        state.aliasError = "Ingresa un alias para guardar tus puntajes.";
                        state.focusAliasInput = true;
                    } else {
                        actions.aliasChanged = true;
                        actions.pendingAlias = clean;
                        state.needsInitialAlias = false;
                        state.editingAlias = false;
                        state.aliasError.clear();
                    }
                }

                drawRecentAliasChips(state, actions, "init", false);

                ImGui::Spacing();
                ImGui::PushStyleColor(ImGuiCol_Button,        ImVec4(0.68f, 0.16f, 0.18f, 0.96f));
                ImGui::PushStyleColor(ImGuiCol_ButtonHovered, ImVec4(0.84f, 0.22f, 0.24f, 1.00f));
                ImGui::PushStyleColor(ImGuiCol_ButtonActive,  ImVec4(0.56f, 0.12f, 0.14f, 1.00f));
                if (ImGui::Button("SALIR DEL JUEGO", ImVec2(-1.0f, 38.0f))) {
                    actions.requestQuit = true;
                }
                ImGui::PopStyleColor(3);
            } else if (state.menuScreen == MenuScreen::Main) {
                ImGui::Spacing();
                drawCenteredText(titleFont, 44.0f, "SANDSHOT", ImVec4(1.00f, 0.84f, 0.34f, 1.0f));
                drawCenteredText(uiFont, 14.0f, "2.5D PIXEL-VOXEL ARENA", ImVec4(0.56f, 0.78f, 0.94f, 0.92f));
                ImGui::Spacing();
                ImGui::Separator();
                ImGui::Spacing();

                drawInlineAliasSection(state, actions, "menu", false);

                ImGui::Spacing();
                ImGui::Separator();
                ImGui::Spacing();

                drawCenteredText(uiFont, 14.0f, "MODO DE JUEGO", ImVec4(0.76f, 0.82f, 0.88f, 0.88f));
                ImGui::Spacing();
                const float modeBtnW = (ImGui::GetContentRegionAvail().x - 10.0f) * 0.5f;
                auto modeBtn = [&](const char* name, game::GameMode m, ImVec4 activeCol, ImVec4 hoverCol) {
                    const bool sel = (settings.gameMode == m);
                    if (sel) {
                        ImGui::PushStyleColor(ImGuiCol_Button, activeCol);
                        ImGui::PushStyleColor(ImGuiCol_ButtonHovered, hoverCol);
                        ImGui::PushStyleColor(ImGuiCol_Text, ImVec4(1.0f, 1.0f, 1.0f, 1.0f));
                    } else {
                        ImGui::PushStyleColor(ImGuiCol_Button, ImVec4(0.11f, 0.16f, 0.24f, 0.92f));
                        ImGui::PushStyleColor(ImGuiCol_ButtonHovered, ImVec4(0.18f, 0.26f, 0.38f, 1.0f));
                        ImGui::PushStyleColor(ImGuiCol_Text, ImVec4(0.74f, 0.80f, 0.86f, 0.95f));
                    }
                    if (ImGui::Button(name, ImVec2(modeBtnW, 38.0f))) {
                        if (settings.gameMode != m) {
                            settings.gameMode = m;
                            actions.gameModeChanged = true;
                            actions.settingsChanged = true;
                        }
                    }
                    ImGui::PopStyleColor(3);
                };
                modeBtn("A · CLÁSICO",       game::GameMode::Classic,     ImVec4(0.82f, 0.48f, 0.10f, 1.0f), ImVec4(0.92f, 0.58f, 0.16f, 1.0f));
                ImGui::SameLine(0.0f, 10.0f);
                modeBtn("B · CORTOCIRCUITO", game::GameMode::ElectroCoop, ImVec4(0.10f, 0.54f, 0.78f, 1.0f), ImVec4(0.16f, 0.66f, 0.90f, 1.0f));

                if (settings.gameMode == game::GameMode::ElectroCoop) {
                    drawCenteredText(uiFont, 12.5f, "Subestación · Pollos Robot · Agua Q · Jefe (5 corazones): Volt-Rex Mk.IX", ImVec4(0.45f, 0.88f, 1.00f, 0.92f));
                } else {
                    drawCenteredText(uiFont, 12.5f, "Santuario · Lanceros · Fuego Q · Jefe (5 corazones): Ignis Rex", ImVec4(0.94f, 0.78f, 0.44f, 0.86f));
                }

                ImGui::Spacing();
                drawCenteredText(uiFont, 14.0f, "DIFICULTAD", ImVec4(0.76f, 0.82f, 0.88f, 0.88f));
                ImGui::Spacing();
                const float btnW = (ImGui::GetContentRegionAvail().x - 24.0f) / 4.0f;
                auto diffBtn = [&](const char* name, game::Difficulty d, ImVec4 activeCol, ImVec4 hoverCol) {
                    const bool sel = (settings.difficulty == d);
                    if (sel) {
                        ImGui::PushStyleColor(ImGuiCol_Button, activeCol);
                        ImGui::PushStyleColor(ImGuiCol_ButtonHovered, hoverCol);
                        ImGui::PushStyleColor(ImGuiCol_Text, ImVec4(1.0f, 1.0f, 1.0f, 1.0f));
                    } else {
                        ImGui::PushStyleColor(ImGuiCol_Button, ImVec4(0.11f, 0.16f, 0.24f, 0.92f));
                        ImGui::PushStyleColor(ImGuiCol_ButtonHovered, ImVec4(0.18f, 0.26f, 0.38f, 1.0f));
                        ImGui::PushStyleColor(ImGuiCol_Text, ImVec4(0.74f, 0.80f, 0.86f, 0.95f));
                    }
                    if (ImGui::Button(name, ImVec2(btnW, 38.0f))) {
                        if (settings.difficulty != d) {
                            settings.difficulty = d;
                            actions.difficultyChanged = true;
                            actions.settingsChanged = true;
                        }
                    }
                    ImGui::PopStyleColor(3);
                };

                diffBtn("FÁCIL",   game::Difficulty::Easy,   ImVec4(0.16f, 0.58f, 0.32f, 1.0f), ImVec4(0.20f, 0.68f, 0.38f, 1.0f));
                ImGui::SameLine(0.0f, 8.0f);
                diffBtn("MEDIO",   game::Difficulty::Medium, ImVec4(0.84f, 0.54f, 0.10f, 1.0f), ImVec4(0.94f, 0.64f, 0.16f, 1.0f));
                ImGui::SameLine(0.0f, 8.0f);
                diffBtn("DIFÍCIL", game::Difficulty::Hard,   ImVec4(0.78f, 0.18f, 0.18f, 1.0f), ImVec4(0.90f, 0.24f, 0.24f, 1.0f));
                ImGui::SameLine(0.0f, 8.0f);
                diffBtn("HARDCORE", game::Difficulty::Hardcore, ImVec4(0.48f, 0.18f, 0.72f, 1.0f), ImVec4(0.58f, 0.26f, 0.84f, 1.0f));

                ImGui::Spacing();
                ImGui::Spacing();

                ImGui::PushStyleColor(ImGuiCol_Button,        ImVec4(0.14f, 0.54f, 0.78f, 1.0f));
                ImGui::PushStyleColor(ImGuiCol_ButtonHovered, ImVec4(0.20f, 0.64f, 0.88f, 1.0f));
                ImGui::PushStyleColor(ImGuiCol_ButtonActive,  ImVec4(0.10f, 0.46f, 0.68f, 1.0f));
                const char* playLabel = state.hasStartedOnce ? "REANUDAR" : "JUGAR";
                if (ImGui::Button(playLabel, ImVec2(-1.0f, 48.0f))) {
                    state.showMainMenu = false;
                    state.hasStartedOnce = true;
                    state.editingAlias = false;
                    state.rebinding = RebindAction::None;
                }
                ImGui::PopStyleColor(3);

                if (state.hasStartedOnce) {
                    if (ImGui::Button("NUEVA PARTIDA", ImVec2(-1.0f, 38.0f))) {
                        actions.requestRestart = true;
                        state.showMainMenu = false;
                        state.editingAlias = false;
                        state.rebinding = RebindAction::None;
                    }
                }

                ImGui::PushStyleColor(ImGuiCol_Button,        ImVec4(0.32f, 0.24f, 0.08f, 0.96f));
                ImGui::PushStyleColor(ImGuiCol_ButtonHovered, ImVec4(0.48f, 0.36f, 0.12f, 1.00f));
                ImGui::PushStyleColor(ImGuiCol_Text,          ImVec4(1.00f, 0.90f, 0.52f, 1.00f));
                if (ImGui::Button("RANKING TOP 10", ImVec2(-1.0f, 38.0f))) {
                    state.menuScreen = MenuScreen::Leaderboard;
                    state.editingAlias = false;
                    state.rebinding = RebindAction::None;
                }
                ImGui::PopStyleColor(3);

                if (ImGui::Button("CONTROLES Y AJUSTES", ImVec2(-1.0f, 38.0f))) {
                    sound.play(game::AudioCueKind::UiClick, 0.0f, 0.75f);
                    state.menuScreen = MenuScreen::Settings;
                    state.editingAlias = false;
                    state.rebinding = RebindAction::None;
                }

                ImGui::PushStyleColor(ImGuiCol_Button,        ImVec4(0.10f, 0.36f, 0.42f, 0.96f));
                ImGui::PushStyleColor(ImGuiCol_ButtonHovered, ImVec4(0.15f, 0.50f, 0.58f, 1.00f));
                ImGui::PushStyleColor(ImGuiCol_Text,          ImVec4(0.68f, 0.98f, 0.94f, 1.00f));
                if (ImGui::Button("LABORATORIO DE SONIDO  [F2]", ImVec2(-1.0f, 38.0f))) {
                    sound.play(game::AudioCueKind::UiClick, 0.0f, 0.78f);
                    state.showMainMenu = false;
                    state.hasStartedOnce = true;
                    state.showSoundLab = true;
                    state.editingAlias = false;
                    state.rebinding = RebindAction::None;
                }
                ImGui::PopStyleColor(3);

                ImGui::Spacing();
                ImGui::PushStyleColor(ImGuiCol_Button,        ImVec4(0.68f, 0.16f, 0.18f, 0.96f));
                ImGui::PushStyleColor(ImGuiCol_ButtonHovered, ImVec4(0.84f, 0.22f, 0.24f, 1.00f));
                ImGui::PushStyleColor(ImGuiCol_ButtonActive,  ImVec4(0.56f, 0.12f, 0.14f, 1.00f));
                if (ImGui::Button("SALIR DEL JUEGO", ImVec2(-1.0f, 40.0f))) {
                    actions.requestQuit = true;
                }
                ImGui::PopStyleColor(3);

                ImGui::Spacing();
                const char* footerHint = (settings.gameMode == game::GameMode::ElectroCoop)
                    ? "Q: Disparo de Agua (cortocircuito) · E/F: Flash · R: Tormenta · F1: Profiler"
                    : "WASD o Click der.: Mover · Q/E/F/R · 25 Q = x2 · F1: Profiler";
                drawCenteredText(uiFont, 12.5f, footerHint, ImVec4(0.62f, 0.72f, 0.80f, 0.82f));
            } else if (state.menuScreen == MenuScreen::Leaderboard) {
                if (drawLeaderboardContent(state, actions, titleFont, "<  VOLVER AL MENÚ")) {
                    state.menuScreen = MenuScreen::Main;
                }
            } else {
                drawCenteredText(titleFont, 26.0f, "CONTROLES Y AJUSTES", ImVec4(1.00f, 0.84f, 0.34f, 1.0f));
                ImGui::Spacing();
                ImGui::Separator();
                ImGui::Spacing();

                drawCenteredText(uiFont, 13.0f, "Movimiento: WASD (suelta para frenar) o Click Derecho", ImVec4(0.66f, 0.82f, 0.94f, 0.92f));
                ImGui::Spacing();

                if (ImGui::BeginTable("##Keybinds", 2, ImGuiTableFlags_SizingStretchProp)) {
                    ImGui::TableSetupColumn("Acción", ImGuiTableColumnFlags_WidthStretch);
                    ImGui::TableSetupColumn("Tecla", ImGuiTableColumnFlags_WidthFixed, 154.0f);

                    const char* qDesc = (settings.gameMode == game::GameMode::ElectroCoop) ? "Disparo de Agua (Cortocircuito)" : "Bola de Fuego";
                    const char* rDesc = (settings.gameMode == game::GameMode::ElectroCoop) ? "Tormenta Cortocircuito (30s)" : "Caos Ultimate (30s)";
                    drawRebindRow(qDesc,                    settings.keys.castQ,          RebindAction::CastQ,          state);
                    drawRebindRow("Destello Arcano",        settings.keys.castE,          RebindAction::CastE,          state);
                    drawRebindRow("Flash / Castigo (Boss)", settings.keys.castF,          RebindAction::CastF,          state);
                    drawRebindRow(rDesc,                    settings.keys.castR,          RebindAction::CastR,          state);
                    drawRebindRow("Detener Click Der.",     settings.keys.stopMove,       RebindAction::StopMove,       state);
                    drawRebindRow("Hitboxes",               settings.keys.toggleHitboxes, RebindAction::ToggleHitboxes, state);
                    drawRebindRow("Mutear Audio",           settings.keys.toggleMute,     RebindAction::ToggleMute,     state);
                    ImGui::EndTable();
                }

                ImGui::Spacing();
                if (ImGui::Button("Restaurar controles por defecto", ImVec2(-1.0f, 30.0f))) {
                    settings.keys.resetDefaults();
                    state.rebinding = RebindAction::None;
                    actions.settingsChanged = true;
                }

                ImGui::Spacing();
                ImGui::Separator();
                ImGui::Spacing();

                drawCenteredText(uiFont, 14.0f, "GRÁFICOS Y RESOLUCIÓN", ImVec4(0.76f, 0.82f, 0.88f, 0.90f));
                ImGui::Spacing();
                const float qGap = 5.0f;
                const float qBtnW = (ImGui::GetContentRegionAvail().x - qGap * 4.0f) / 5.0f;
                ImGui::PushFont(uiFont, 14.0f);
                for (int qi = 0; qi < sim::kQualityPresetCount; ++qi) {
                    if (qi > 0) ImGui::SameLine(0.0f, qGap);
                    const bool sel = (tuning.qualityPreset == qi);
                    if (sel) {
                        ImGui::PushStyleColor(ImGuiCol_Button,        ImVec4(0.16f, 0.56f, 0.82f, 1.0f));
                        ImGui::PushStyleColor(ImGuiCol_ButtonHovered, ImVec4(0.24f, 0.66f, 0.92f, 1.0f));
                        ImGui::PushStyleColor(ImGuiCol_Text,          ImVec4(1.00f, 1.00f, 1.00f, 1.0f));
                    } else {
                        ImGui::PushStyleColor(ImGuiCol_Button,        ImVec4(0.11f, 0.16f, 0.24f, 0.92f));
                        ImGui::PushStyleColor(ImGuiCol_ButtonHovered, ImVec4(0.18f, 0.26f, 0.38f, 1.0f));
                        ImGui::PushStyleColor(ImGuiCol_Text,          ImVec4(0.74f, 0.80f, 0.86f, 0.95f));
                    }
                    if (ImGui::Button(sim::kQualityPresets[qi].shortLabel, ImVec2(qBtnW, 32.0f))) {
                        if (tuning.qualityPreset != qi) {
                            const auto& qp = sim::kQualityPresets[qi];
                            tuning.qualityPreset = qi;
                            tuning.activeParticles = static_cast<int>(qp.particleCount);
                            tuning.pressureIters = qp.pressureIters;
                            tuning.sandPasses = qp.sandPasses;
                            settings.qualityPreset = qi;
                            actions.presetChanged = true;
                            actions.settingsChanged = true;
                        }
                    }
                    ImGui::PopStyleColor(3);
                }
                ImGui::PopFont();
                {
                    const auto& qp = sim::kQualityPresets[std::clamp(tuning.qualityPreset, 0, sim::kQualityPresetCount - 1)];
                    char qInfo[128];
                    std::snprintf(qInfo, sizeof(qInfo), "%ux%u · Fluido %ux%u · %uk part.",
                                  qp.simWidth, qp.simHeight, qp.fluidWidth, qp.fluidHeight, qp.particleCount / 1000u);
                    drawCenteredText(uiFont, 13.0f, qInfo, ImVec4(0.62f, 0.78f, 0.90f, 0.88f));
                }

                ImGui::Spacing();
                ImGui::Separator();
                ImGui::Spacing();

                int volPct = static_cast<int>(std::round(settings.masterVolume * 100.0f));
                if (ImGui::SliderInt("Volumen General", &volPct, 0, 130, "%d%%")) {
                    settings.masterVolume = static_cast<float>(volPct) * 0.01f;
                    actions.settingsChanged = true;
                }
                int hitPct = static_cast<int>(std::round(settings.hitmarkerVolume * 100.0f));
                if (ImGui::SliderInt("Hitmarker Q", &hitPct, 0, 150, "%d%%")) {
                    settings.hitmarkerVolume = static_cast<float>(hitPct) * 0.01f;
                    actions.settingsChanged = true;
                }
                int ambPct = static_cast<int>(std::round(settings.ambientVolume * 100.0f));
                if (ImGui::SliderInt("Ambiente", &ambPct, 0, 100, "%d%%")) {
                    settings.ambientVolume = static_cast<float>(ambPct) * 0.01f;
                    actions.settingsChanged = true;
                }
                if (ImGui::Checkbox("Silenciar", &settings.audioMuted)) {
                    actions.settingsChanged = true;
                }
                ImGui::SameLine(135.0f);
                if (ImGui::Checkbox("Ambiente ON", &settings.ambientEnabled)) {
                    actions.settingsChanged = true;
                }
                ImGui::SameLine(260.0f);
                if (ImGui::Checkbox("Full [F11]", &settings.fullscreen)) {
                    actions.fullscreenChanged = true;
                    actions.settingsChanged = true;
                }

                ImGui::Spacing();
                ImGui::PushStyleColor(ImGuiCol_Button, ImVec4(0.16f, 0.48f, 0.72f, 1.0f));
                if (ImGui::Button("<  VOLVER AL MENÚ", ImVec2(-1.0f, 40.0f))) {
                    state.menuScreen = MenuScreen::Main;
                    state.rebinding = RebindAction::None;
                }
                ImGui::PopStyleColor();
            }
        }
        ImGui::End();
        ImGui::PopStyleVar();
    }

    // --- 3. Game Over Statistics & Prorated Final Score Modal ---
    if (world.isRunOver() && !state.showMainMenu) {
        bgDl->AddRectFilled({0.0f, 0.0f}, disp, IM_COL32(8, 6, 14, 145));
        ImGui::SetNextWindowPos({disp.x * 0.5f, disp.y * 0.49f}, ImGuiCond_Always, {0.5f, 0.5f});
        const float goWinW = state.showGameOverLeaderboard ? 560.0f : 504.0f;
        ImGui::SetNextWindowSize({goWinW, 0.0f}, ImGuiCond_Always);
        ImGui::SetNextWindowSizeConstraints(ImVec2(goWinW, 0.0f), ImVec2(goWinW, std::max(340.0f, disp.y - 28.0f)));
        ImGui::SetNextWindowBgAlpha(0.96f);
        ImGui::PushStyleVar(ImGuiStyleVar_WindowBorderSize, 0.0f);
        ImGui::PushStyleVar(ImGuiStyleVar_WindowPadding, ImVec2(20.0f, 16.0f));
        ImGuiWindowFlags flags = ImGuiWindowFlags_NoTitleBar | ImGuiWindowFlags_NoResize |
                                 ImGuiWindowFlags_NoMove | ImGuiWindowFlags_NoSavedSettings;

        if (ImGui::Begin("##GameOver", nullptr, flags)) {
            drawModalSanctuaryChrome();
            ImDrawList* wdl = ImGui::GetWindowDrawList();

            if (state.showGameOverLeaderboard) {
                if (drawLeaderboardContent(state, actions, titleFont, "<  VOLVER A RESULTADOS")) {
                    state.showGameOverLeaderboard = false;
                }
            } else {
                const auto br = (state.lastRunBreakdown.kills > 0u || state.lastRunBreakdown.finalScore > 0u || state.lastRunBreakdown.distanceKm > 0.0f)
                    ? state.lastRunBreakdown
                    : world.computeFinalScore();

                // 1. Header + Filigree Rule
                if (world.isVictory()) {
                    drawCenteredText(titleFont, 30.0f, "¡VICTORIA!", ImVec4(1.00f, 0.84f, 0.32f, 1.0f));
                } else {
                    drawCenteredText(titleFont, 30.0f, "DERROTADO", ImVec4(0.95f, 0.28f, 0.28f, 1.0f));
                }
                {
                    const ImVec2 cp = ImGui::GetCursorScreenPos();
                    const float availW = ImGui::GetContentRegionAvail().x;
                    drawFiligreeRule(wdl, cp.x + availW * 0.5f, cp.y + 2.0f, 165.0f, kGoldAntique, 0.92f);
                    ImGui::Dummy(ImVec2(availW, 9.0f));
                }

                // 2. Hero Prorated Final Score Plaque (with 0.65s count-up!)
                {
                    const float availW = ImGui::GetContentRegionAvail().x;
                    const float heroH = 84.0f;
                    const ImVec2 pMin = ImGui::GetCursorScreenPos();
                    const ImVec2 pMax{pMin.x + availW, pMin.y + heroH};
                    const float hCx = pMin.x + availW * 0.5f;

                    drawChamferPanel(wdl, pMin, pMax, 8.0f, IM_COL32(34, 28, 16, 240), IM_COL32(14, 16, 24, 242), kGoldAntique, 1.5f, false);
                    drawCornerClasps(wdl, pMin, pMax, 8.0f, 10.0f, kGoldBright);

                    const char* lbl = "PUNTAJE FINAL PRORRATEADO";
                    const ImVec2 lSz = uiFont->CalcTextSizeA(11.0f, FLT_MAX, 0.0f, lbl);
                    wdl->AddText(uiFont, 11.0f, {hCx - lSz.x * 0.5f, pMin.y + 6.0f}, kGoldAntique, lbl);

                    const float countT = easeOutCubic(std::clamp(state.gameOverRevealTimer / 0.65f, 0.0f, 1.0f));
                    const auto shownFinal = static_cast<std::uint32_t>(std::lround(static_cast<double>(br.finalScore) * static_cast<double>(countT)));
                    char finBuf[32];
                    std::snprintf(finBuf, sizeof(finBuf), "%u", shownFinal);
                    const ImVec2 fSz = titleFont->CalcTextSizeA(44.0f, FLT_MAX, 0.0f, finBuf);
                    wdl->AddText(titleFont, 44.0f, {hCx - fSz.x * 0.5f + 2.0f, pMin.y + 18.0f}, IM_COL32(0, 0, 0, 225), finBuf);
                    wdl->AddText(titleFont, 44.0f, {hCx - fSz.x * 0.5f, pMin.y + 16.0f}, IM_COL32(255, 242, 184, 255), finBuf);

                    // Achievement pill
                    char badgeBuf[80] = "";
                    ImU32 badgeBg = IM_COL32(24, 30, 42, 230);
                    ImU32 badgeRim = kGoldMuted;
                    ImU32 badgeTxt = kTextSlate;
                    bool goldDiamonds = false;
                    if (state.lastRunWasPractice) {
                        std::snprintf(badgeBuf, sizeof(badgeBuf), "MODO PRÁCTICA (NO GUARDADO)");
                    } else if (state.lastRunWasNewBest) {
                        std::snprintf(badgeBuf, sizeof(badgeBuf), "NUEVO RÉCORD GLOBAL (#1)");
                        badgeBg = IM_COL32(66, 46, 12, 240);
                        badgeRim = kSolarGold;
                        badgeTxt = kGoldBright;
                        goldDiamonds = true;
                    } else if (br.finalScore > 0u && state.lastSavedRunRank >= 1 && state.lastSavedRunRank <= 10) {
                        std::snprintf(badgeBuf, sizeof(badgeBuf), "ENTRASTE AL TOP 10 · PUESTO #%d", state.lastSavedRunRank);
                        badgeBg = IM_COL32(12, 46, 56, 240);
                        badgeRim = kTealArcane;
                        badgeTxt = kTealBright;
                    } else {
                        std::snprintf(badgeBuf, sizeof(badgeBuf), "MEJOR HISTÓRICO: %u PTS", world.bestScore());
                    }

                    const ImVec2 bSz = uiFont->CalcTextSizeA(11.5f, FLT_MAX, 0.0f, badgeBuf);
                    const float pillW = bSz.x + (goldDiamonds ? 34.0f : 20.0f);
                    const ImVec2 pbMin{hCx - pillW * 0.5f, pMax.y - 22.0f};
                    const ImVec2 pbMax{hCx + pillW * 0.5f, pMax.y - 4.0f};
                    drawChamferPanel(wdl, pbMin, pbMax, 4.0f, badgeBg, kObsidianDeep, badgeRim, 1.1f, false);
                    wdl->AddText(uiFont, 11.5f, {hCx - bSz.x * 0.5f, pbMin.y + 2.0f}, badgeTxt, badgeBuf);
                    if (goldDiamonds) {
                        drawDiamond(wdl, {pbMin.x + 9.0f, (pbMin.y + pbMax.y) * 0.5f}, 3.2f, 3.2f, kSolarGold);
                        drawDiamond(wdl, {pbMax.x - 9.0f, (pbMin.y + pbMax.y) * 0.5f}, 3.2f, 3.2f, kSolarGold);
                    }

                    ImGui::Dummy(ImVec2(availW, heroH + 6.0f));
                }

                // 3. 2x2 Stat Card Grid (Kills, Max Streak Q, Distance km, Survival Time)
                {
                    const float availW = ImGui::GetContentRegionAvail().x;
                    const float gutter = 8.0f;
                    const float cardW = (availW - gutter) * 0.5f;
                    const float cardH = 66.0f;
                    const ImVec2 gridPos = ImGui::GetCursorScreenPos();

                    // Card 1: Objetivos asesinados
                    char killsVal[24], killsSub[48];
                    std::snprintf(killsVal, sizeof(killsVal), "%u", br.kills);
                    std::snprintf(killsSub, sizeof(killsSub), "+%u pts combate", br.combatScore);
                    drawStatCard(wdl, uiFont, titleFont,
                                 gridPos, {gridPos.x + cardW, gridPos.y + cardH},
                                 kGoldAntique, "OBJETIVOS ASESINADOS", killsVal, kTextIvory, killsSub, kGoldBright);

                    // Card 2: Mayor racha de skillshots (Q)
                    const bool reachedX2 = (br.bestStreak >= cfg.skillshotStreakThreshold);
                    char strVal[24], strSub[48];
                    std::snprintf(strVal, sizeof(strVal), "%u", br.bestStreak);
                    std::snprintf(strSub, sizeof(strSub), "+%u bono precisión", br.streakBonus);
                    drawStatCard(wdl, uiFont, titleFont,
                                 {gridPos.x + cardW + gutter, gridPos.y},
                                 {gridPos.x + availW, gridPos.y + cardH},
                                 reachedX2 ? kSolarGold : kTealArcane,
                                 "MAYOR RACHA (Q)", strVal, reachedX2 ? kSolarGold : kTextIvory,
                                 strSub, kAmberFire, reachedX2);

                    // Card 3: Distancia recorrida (km) + Kiting rating tier
                    const char* kiteTier = "Estático";
                    ImU32 kiteCol = IM_COL32(240, 110, 100, 255);
                    if (br.activeMoveRatio >= 0.78f) {
                        kiteTier = "Maestro Kiter";
                        kiteCol = IM_COL32(78, 240, 186, 255);
                    } else if (br.activeMoveRatio >= 0.55f) {
                        kiteTier = "Ágil";
                        kiteCol = IM_COL32(92, 228, 242, 255);
                    } else if (br.activeMoveRatio >= 0.30f) {
                        kiteTier = "Moderado";
                        kiteCol = kGoldAntique;
                    }
                    char kmVal[24], kmSub[64];
                    std::snprintf(kmVal, sizeof(kmVal), "%.2f km", br.distanceKm);
                    std::snprintf(kmSub, sizeof(kmSub), "%s · %.2fx", kiteTier, br.mobilityMultiplier);
                    drawStatCard(wdl, uiFont, titleFont,
                                 {gridPos.x, gridPos.y + cardH + gutter},
                                 {gridPos.x + cardW, gridPos.y + cardH * 2.0f + gutter},
                                 kTealArcane, "DISTANCIA RECORRIDA", kmVal, kTealBright, kmSub, kiteCol);

                    // Card 4: Tiempo sobrevivido & Dificultad
                    char timeVal[24], timeSub[64];
                    formatDuration(world.survivalTime(), timeVal, sizeof(timeVal));
                    std::snprintf(timeSub, sizeof(timeSub), "%s · Mejor: %u", game::difficultyLabel(world.difficulty()), world.bestScore());
                    drawStatCard(wdl, uiFont, titleFont,
                                 {gridPos.x + cardW + gutter, gridPos.y + cardH + gutter},
                                 {gridPos.x + availW, gridPos.y + cardH * 2.0f + gutter},
                                 difficultyColorU32(world.difficulty()),
                                 "TIEMPO SOBREVIVIDO", timeVal, kTextIvory, timeSub, difficultyColorU32(world.difficulty()));

                    ImGui::Dummy(ImVec2(availW, cardH * 2.0f + gutter + 6.0f));
                }

                // 4. 1-Line Transparent Color-Coded Proration Formula Ribbon
                {
                    const float availW = ImGui::GetContentRegionAvail().x;
                    const float ribH = 28.0f;
                    const ImVec2 rMin = ImGui::GetCursorScreenPos();
                    const ImVec2 rMax{rMin.x + availW, rMin.y + ribH};
                    drawChamferPanel(wdl, rMin, rMax, 5.0f, IM_COL32(28, 24, 16, 236), kObsidianDeep, kGoldMuted, 1.1f, false);

                    char p1[32], p2[32], p3[32], p4[32];
                    std::snprintf(p1, sizeof(p1), "(%u combate", br.combatScore);
                    std::snprintf(p2, sizeof(p2), " + %u racha)", br.streakBonus);
                    std::snprintf(p3, sizeof(p3), " × %.2fx mov", br.mobilityMultiplier);
                    std::snprintf(p4, sizeof(p4), " = %u pts", br.finalScore);

                    const float fp = 12.5f;
                    const float w1 = uiFont->CalcTextSizeA(fp, FLT_MAX, 0.0f, p1).x;
                    const float w2 = uiFont->CalcTextSizeA(fp, FLT_MAX, 0.0f, p2).x;
                    const float w3 = uiFont->CalcTextSizeA(fp, FLT_MAX, 0.0f, p3).x;
                    const float w4 = uiFont->CalcTextSizeA(fp, FLT_MAX, 0.0f, p4).x;
                    float fx = rMin.x + (availW - (w1 + w2 + w3 + w4)) * 0.5f;
                    const float fy = rMin.y + (ribH - 13.0f) * 0.5f;
                    wdl->AddText(uiFont, fp, {fx, fy}, kGoldBright, p1); fx += w1;
                    wdl->AddText(uiFont, fp, {fx, fy}, kAmberFire,  p2); fx += w2;
                    wdl->AddText(uiFont, fp, {fx, fy}, kTealBright, p3); fx += w3;
                    wdl->AddText(uiFont, fp, {fx, fy}, kSolarGold,  p4);

                    ImGui::Dummy(ImVec2(availW, ribH + 6.0f));
                }

                // 5. Inline Alias Switcher & Action Buttons
                drawInlineAliasSection(state, actions, "gameover", !state.lastRunWasPractice);
                ImGui::Spacing();

                ImGui::PushStyleColor(ImGuiCol_Button, ImVec4(0.11f, 0.44f, 0.60f, 1.0f));
                ImGui::PushStyleColor(ImGuiCol_ButtonHovered, ImVec4(0.16f, 0.56f, 0.75f, 1.0f));
                if (ImGui::Button("JUGAR DE NUEVO  [SPACE]", ImVec2(-1.0f, 40.0f))) {
                    state.editingAlias = false;
                    actions.requestRestart = true;
                }
                ImGui::PopStyleColor(2);

                const float halfW = (ImGui::GetContentRegionAvail().x - 8.0f) * 0.5f;
                ImGui::PushStyleColor(ImGuiCol_Button,        ImVec4(0.30f, 0.22f, 0.07f, 0.96f));
                ImGui::PushStyleColor(ImGuiCol_ButtonHovered, ImVec4(0.46f, 0.34f, 0.11f, 1.00f));
                ImGui::PushStyleColor(ImGuiCol_Text,          ImVec4(1.00f, 0.90f, 0.52f, 1.00f));
                if (ImGui::Button("RANKING TOP 10", ImVec2(halfW, 34.0f))) {
                    state.editingAlias = false;
                    state.showGameOverLeaderboard = true;
                }
                ImGui::PopStyleColor(3);

                ImGui::SameLine(0.0f, 8.0f);
                ImGui::PushStyleColor(ImGuiCol_Button,        ImVec4(0.10f, 0.16f, 0.24f, 0.96f));
                ImGui::PushStyleColor(ImGuiCol_ButtonHovered, ImVec4(0.16f, 0.25f, 0.37f, 1.00f));
                if (ImGui::Button("MENÚ  [ESC]", ImVec2(halfW, 34.0f))) {
                    state.editingAlias = false;
                    state.showGameOverLeaderboard = false;
                    state.showMainMenu = true;
                    state.menuScreen = MenuScreen::Main;
                }
                ImGui::PopStyleColor(2);

                ImGui::PushStyleColor(ImGuiCol_Button,        ImVec4(0.46f, 0.11f, 0.14f, 0.96f));
                ImGui::PushStyleColor(ImGuiCol_ButtonHovered, ImVec4(0.62f, 0.16f, 0.20f, 1.00f));
                if (ImGui::Button("SALIR DEL JUEGO", ImVec2(-1.0f, 30.0f))) {
                    actions.requestQuit = true;
                }
                ImGui::PopStyleColor(2);
            }
        }
        ImGui::End();
        ImGui::PopStyleVar(2);
    }

    // --- 4. Collapsible Vulkan GPU Profiler & Tuning Drawer (F1 / Tab) ---
    if (state.showProfilerPanel) {
        ImGui::SetNextWindowPos({14.0f, 100.0f}, ImGuiCond_FirstUseEver);
        ImGui::SetNextWindowSize({375.0f, 0.0f}, ImGuiCond_FirstUseEver);
        if (ImGui::Begin("Sandshot - Vulkan GPU Profiler [F1]", &state.showProfilerPanel)) {
            const auto& t = engine.gpuTimings();
            ImGui::TextColored(ImVec4(0.45f, 0.95f, 0.74f, 1.0f), "%s", engine.gpuName().c_str());
            ImGui::Text("FPS: %.1f (%.2f ms CPU) | GPU: %.2f ms", state.fpsSmoothed, state.frameMsSmoothed, t.totalGpuMs);
            ImGui::Text("Grid: %ux%u (%.2fM cells) | Fluid: %ux%u",
                        engine.simWidth(), engine.simHeight(),
                        static_cast<double>(engine.simWidth()) * engine.simHeight() / 1e6,
                        engine.fluidWidth(), engine.fluidHeight());
            ImGui::Text("Modo: %s | NPCs: %zu | Bajas: %u | Racha Q: %u | ValErr: %u",
                        game::gameModeLabel(world.gameMode()),
                        world.npcs().size(), world.kills(), world.skillshotStreak(),
                        engine.validationErrors());

            ImGui::SeparatorText("Vulkan Timestamp Queries (ms)");
            auto passBar = [&](const char* label, float ms) {
                char ovTxt[32];
                std::snprintf(ovTxt, sizeof(ovTxt), "%.3f ms", ms);
                const float frac = std::clamp(ms / 8.0f, 0.0f, 1.0f);
                ImGui::ProgressBar(frac, ImVec2(140.0f, 0.0f), ovTxt);
                ImGui::SameLine();
                ImGui::TextUnformatted(label);
            };
            passBar("Fluid Inject+Advect", t.fluidInjectAdvectMs);
            passBar("Fluid Vorticity",     t.fluidVorticityMs);
            passBar("Fluid Pressure",      t.fluidPressureMs);
            passBar("Sand CA (Margolus)",  t.sandCaMs);
            passBar("2.5D Particles",      t.particlesMs);
            passBar("2.5D Voxel + SDF",    t.compositeLightMs);
            passBar("HDR Bloom + ACES",    t.bloomToneMapMs);
            passBar("ImGui HUD",           t.imguiHudMs);

            ImGui::SeparatorText("GPU Stress & Quality");
            const char* presetNames[sim::kQualityPresetCount] = {
                sim::kQualityPresets[0].name,
                sim::kQualityPresets[1].name,
                sim::kQualityPresets[2].name,
                sim::kQualityPresets[3].name,
                sim::kQualityPresets[4].name,
            };
            if (ImGui::Combo("Resolution", &tuning.qualityPreset, presetNames, sim::kQualityPresetCount)) {
                const auto& qp = sim::kQualityPresets[tuning.qualityPreset];
                tuning.activeParticles = static_cast<int>(qp.particleCount);
                tuning.pressureIters = qp.pressureIters;
                tuning.sandPasses = qp.sandPasses;
                settings.qualityPreset = tuning.qualityPreset;
                actions.presetChanged = true;
                actions.settingsChanged = true;
            }
            ImGui::SliderInt("Particles", &tuning.activeParticles, 16384, static_cast<int>(vk::VulkanEngine::kMaxParticles));
            ImGui::SliderInt("Fluid Jacobi Iters", &tuning.pressureIters, 8, 48);
            tuning.pressureIters = std::max(8, (tuning.pressureIters / 4) * 4);
            ImGui::SliderInt("Sand Margolus Passes", &tuning.sandPasses, 1, 4);

            bool vsync = tuning.vsync;
            if (ImGui::Checkbox("VSync (FIFO)", &vsync)) {
                tuning.vsync = vsync;
                actions.vsyncChanged = true;
            }
            ImGui::SameLine();
            ImGui::Checkbox("Auto Chaos Stress", &state.chaosLoop);

            if (ImGui::Button("Stress Burst", ImVec2(165, 30))) {
                actions.requestChaosBurst = true;
            }
            ImGui::SameLine();
            if (ImGui::Button("Reset Arena", ImVec2(165, 30))) {
                actions.requestResetTerrain = true;
            }

            ImGui::SeparatorText("Fluid, Fire & Visuals");
            ImGui::SliderFloat("Vorticity", &tuning.vorticity, 0.0f, 45.0f);
            ImGui::SliderFloat("Smoke Persistence", &tuning.dyeDissipation, 0.85f, 0.975f);
            ImGui::SliderFloat("Fire Spread", &tuning.fireSpread, 0.0f, 0.65f);
            ImGui::SliderFloat("Bloom", &tuning.bloomIntensity, 0.0f, 1.8f);
            ImGui::SliderFloat("Ambient Light", &tuning.ambientLight, 0.25f, 1.10f);

            ImGui::SeparatorText("Gameplay & Hitboxes");
            ImGui::Checkbox("Show Hitboxes", &tuning.showHitboxes);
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

            ImGui::SeparatorText("Orbes / Objetivos en el Piso");
            ImGui::Text("Fase: %s | Orbes: %zu | Monedas: %u",
                        game::gamePhaseLabel(world.currentGamePhase()),
                        world.floorPickups().size(), world.coinsCollected());
            bool autoPk = world.autoPickups();
            if (ImGui::Checkbox("Auto-Spawn Orbes", &autoPk)) {
                world.setAutoPickups(autoPk);
            }
            if (ImGui::Button("Tesoro", ImVec2(80, 24)))  { world.setGodMode(true); world.spawnPickupFromGroup(game::PickupGroup::Treasure, false); }
            ImGui::SameLine();
            if (ImGui::Button("Ataque", ImVec2(80, 24)))  { world.setGodMode(true); world.spawnPickupFromGroup(game::PickupGroup::Attack, false); }
            ImGui::SameLine();
            if (ImGui::Button("Control", ImVec2(80, 24))) { world.setGodMode(true); world.spawnPickupFromGroup(game::PickupGroup::Control, false); }
            ImGui::SameLine();
            if (ImGui::Button("Tempo", ImVec2(80, 24)))   { world.setGodMode(true); world.spawnPickupFromGroup(game::PickupGroup::Tempo, false); }

            ImGui::SeparatorText("Jefe / Boss (Práctica)");
            if (world.isBossActive()) {
                ImGui::Text("Boss: %s | HP: %.0f / %.0f | Rango F: %s",
                            game::bossName(world.boss().kind), world.boss().hp, world.boss().maxHp,
                            world.isPlayerInCastigoRange() ? "SI" : "NO");
                if (ImGui::Button("Bajar Boss a 300 HP (Castigo)", ImVec2(-1.0f, 26.0f))) {
                    world.setBossHpForTesting(world.config().castigoExecuteHp);
                }
            } else {
                ImGui::Text("Corazones: %d / %d (Jefe al llegar a 5)", world.totalHearts(), world.config().bossTriggerHearts);
                if (ImGui::Button("Invocar Boss ahora (5 Corazones)", ImVec2(-1.0f, 26.0f))) {
                    actions.requestSpawnBossPractice = true;
                }
            }
        }
        ImGui::End();
    }

    // --- 5. Interactive Sound Lab Drawer [F2] (Live Mixer + Ducking Meters + Full Audition Board!) ---
    if (state.showSoundLab) {
        const float labW = std::min(460.0f, disp.x * 0.36f);
        const float labH = std::max(460.0f, disp.y - 68.0f);
        ImGui::SetNextWindowPos({std::max(14.0f, disp.x - labW - 14.0f), 42.0f}, ImGuiCond_FirstUseEver);
        ImGui::SetNextWindowSize({labW, labH}, ImGuiCond_FirstUseEver);
        ImGui::SetNextWindowBgAlpha(0.93f);

        if (ImGui::Begin("Sandshot — Laboratorio de Sonido [F2]", &state.showSoundLab)) {
            using K = game::AudioCueKind;
            const bool isElectro = world.isElectroCoop();
            const std::uint8_t modeFlag = isElectro ? game::AudioCueFlag::ElectroMode : 0u;
            const std::uint8_t qPrevFlags = static_cast<std::uint8_t>(
                modeFlag |
                (state.labOverdrivePreview ? game::AudioCueFlag::OverdriveX2 : 0u) |
                (state.labRapidPreview ? game::AudioCueFlag::RapidQ : 0u)
            );
            const float availW = ImGui::GetContentRegionAvail().x;
            const float gap = ImGui::GetStyle().ItemSpacing.x;
            auto colW = [&](int cols) {
                return std::max(44.0f, (availW - gap * static_cast<float>(cols - 1)) / static_cast<float>(cols));
            };

            // 1. Live Mixer, Peak Meters & Real-Time Micro-Ducking Telemetry
            ImGui::TextColored(ImVec4(0.45f, 0.96f, 0.85f, 1.0f),
                               "Voces: %2d/64  |  Duck World: %5.1f dB  |  Combat: %5.1f dB",
                               sound.activeVoiceCount(), sound.worldDuckDb(), sound.combatDuckDb());

            const float pkL = std::clamp(sound.peakLevelL(), 0.0f, 1.0f);
            const float pkR = std::clamp(sound.peakLevelR(), 0.0f, 1.0f);
            ImGui::PushStyleColor(ImGuiCol_PlotHistogram, pkL > 0.88f ? ImVec4(0.96f, 0.32f, 0.24f, 1.0f) : ImVec4(0.24f, 0.82f, 0.68f, 1.0f));
            ImGui::ProgressBar(pkL, ImVec2(colW(2), 16.0f), "L");
            ImGui::PopStyleColor();
            ImGui::SameLine();
            ImGui::PushStyleColor(ImGuiCol_PlotHistogram, pkR > 0.88f ? ImVec4(0.96f, 0.32f, 0.24f, 1.0f) : ImVec4(0.24f, 0.82f, 0.68f, 1.0f));
            ImGui::ProgressBar(pkR, ImVec2(colW(2), 16.0f), "R");
            ImGui::PopStyleColor();

            int masterPct = static_cast<int>(std::round(settings.masterVolume * 100.0f));
            if (ImGui::SliderInt("Master", &masterPct, 0, 130, "%d%%")) {
                settings.masterVolume = static_cast<float>(masterPct) * 0.01f;
                actions.settingsChanged = true;
            }
            int hitPct = static_cast<int>(std::round(settings.hitmarkerVolume * 100.0f));
            if (ImGui::SliderInt("Hitmarker Q", &hitPct, 0, 150, "%d%%")) {
                settings.hitmarkerVolume = static_cast<float>(hitPct) * 0.01f;
                actions.settingsChanged = true;
            }
            int ambPct = static_cast<int>(std::round(settings.ambientVolume * 100.0f));
            if (ImGui::SliderInt("Ambiente", &ambPct, 0, 100, "%d%%")) {
                settings.ambientVolume = static_cast<float>(ambPct) * 0.01f;
                actions.settingsChanged = true;
            }
            if (ImGui::Checkbox("Ambiente ON", &settings.ambientEnabled)) {
                actions.settingsChanged = true;
            }
            ImGui::SameLine();
            if (ImGui::Checkbox("Mute", &settings.audioMuted)) {
                actions.settingsChanged = true;
            }
            ImGui::SameLine();
            if (ImGui::SmallButton(isElectro ? "Ir a Clásico" : "Ir a Cortocircuito")) {
                settings.gameMode = isElectro ? game::GameMode::Classic : game::GameMode::ElectroCoop;
                actions.gameModeChanged = true;
                actions.settingsChanged = true;
            }

            // 2. Arena Sandbox (Test live with WASD + Q/E/F/R right in the clearing!)
            ImGui::SeparatorText("Arena en Vivo (Juega con WASD + Q / E / F / R)");
            bool god = world.godMode();
            if (ImGui::Checkbox("God Mode", &god)) world.setGodMode(god);
            ImGui::SameLine();
            bool autoSp = world.autoSpawn();
            if (ImGui::Checkbox("Oleadas Auto", &autoSp)) world.setAutoSpawn(autoSp);
            ImGui::SameLine();
            if (ImGui::SmallButton("Reset CDs")) {
                world.resetCooldowns();
                sound.play(K::SkillReadyR, 0.0f, 0.7f);
            }

            const auto& pl = world.player();
            const float w4 = colW(4);
            if (ImGui::Button("+1 Dummy", ImVec2(w4, 26))) {
                world.spawnNpcAt(pl.pos + game::Vec2{145.0f, 0.0f}, 0.01f);
            }
            ImGui::SameLine();
            if (ImGui::Button("+Par Colat.", ImVec2(w4, 26))) {
                world.spawnNpcAt(pl.pos + game::Vec2{155.0f, -8.0f}, 0.01f);
                world.spawnNpcAt(pl.pos + game::Vec2{162.0f, 10.0f}, 0.01f);
            }
            ImGui::SameLine();
            if (ImGui::Button("+Pack x8", ImVec2(w4, 26))) {
                for (int i = 0; i < 8; ++i) {
                    const float a = static_cast<float>(i) * (6.2831853f / 8.0f);
                    world.spawnNpcAt(pl.pos + game::Vec2{std::cos(a), std::sin(a)} * 115.0f, 8.0f);
                }
            }
            ImGui::SameLine();
            if (ImGui::Button("+5 Monedas", ImVec2(w4, 26))) {
                world.spawnPickup(game::PickupKind::GoldCoins, false);
            }

            const float w5 = colW(5);
            if (ImGui::Button("Racha 24", ImVec2(w5, 24))) {
                world.setSkillshotStreakForLab(24u);
                world.spawnNpcAt(pl.pos + game::Vec2{130.0f, 0.0f}, 0.01f);
            }
            ImGui::SameLine();
            if (ImGui::Button("Triple Q", ImVec2(w5, 24))) {
                world.spawnPickup(game::PickupKind::TripleQ, true);
            }
            ImGui::SameLine();
            if (ImGui::Button("Rebote", ImVec2(w5, 24))) {
                world.spawnPickup(game::PickupKind::BounceQ, true);
            }
            ImGui::SameLine();
            if (ImGui::Button("Frenesí", ImVec2(w5, 24))) {
                world.spawnPickup(game::PickupKind::RapidQ, true);
            }
            ImGui::SameLine();
            if (ImGui::Button("Escudo", ImVec2(w5, 24))) {
                world.spawnPickup(game::PickupKind::ArcaneShield, true);
            }

            // 3. Direct Sound Audition Board — THE Q (Star of the Show!)
            ImGui::SeparatorText("Estrella: La Q (Round-Robin + Pentatónica)");
            ImGui::SliderFloat("Paneo L/R", &state.labPan, -0.8f, 0.8f, "%.2f");
            ImGui::SliderInt("Racha Q (1..30)", &state.labStreak, 1, 30);
            ImGui::Checkbox("Overdrive x2", &state.labOverdrivePreview);
            ImGui::SameLine();
            ImGui::Checkbox("Rapid Q (0.25s)", &state.labRapidPreview);

            const float w3 = colW(3);
            if (ImGui::Button("Cast Q (5x RR)", ImVec2(w3, 28))) {
                sound.play(isElectro ? K::CastRainQ : K::CastQ, state.labPan, 0.92f, 1.0f, 0, qPrevFlags);
            }
            ImGui::SameLine();
            if (ImGui::Button("Q Impacto +1", ImVec2(w3, 28))) {
                const auto st = static_cast<std::int16_t>(state.labStreak);
                const std::uint8_t fl = static_cast<std::uint8_t>(modeFlag | (state.labStreak >= 25 ? game::AudioCueFlag::OverdriveX2 : 0u));
                sound.play(K::QHitmarker, state.labPan, 0.90f, 1.0f, st, fl);
                sound.play(isElectro ? K::ShortCircuitBlast : K::FireballImpact, state.labPan, 0.98f, 1.0f, st, fl);
                if (state.labStreak == 25) {
                    sound.play(K::StreakOverdriveX2, 0.0f, 1.0f, 1.0f, 25, game::AudioCueFlag::StereoWide);
                } else if (state.labStreak > 0 && state.labStreak < 25 && (state.labStreak % 5) == 0) {
                    sound.play(K::StreakMilestone, state.labPan, 0.80f, 1.0f, static_cast<std::int16_t>(state.labStreak / 5), game::AudioCueFlag::StereoWide);
                }
                state.labStreak = (state.labStreak >= 30) ? 1 : (state.labStreak + 1);
            }
            ImGui::SameLine();
            if (ImGui::Button("Hitmarker++", ImVec2(w3, 28))) {
                sound.play(K::QHitmarker, state.labPan, 0.95f, 1.0f, static_cast<std::int16_t>(state.labStreak), qPrevFlags);
                state.labStreak = (state.labStreak >= 30) ? 1 : (state.labStreak + 1);
            }

            if (ImGui::Button("Colateral x2", ImVec2(w4, 25))) {
                sound.play(K::QHitmarker, state.labPan, 0.88f, 1.0f, static_cast<std::int16_t>(state.labStreak), qPrevFlags);
                sound.play(K::QCollateral, state.labPan, 0.92f, 1.0f, static_cast<std::int16_t>(state.labStreak), game::AudioCueFlag::StereoWide);
            }
            ImGui::SameLine();
            if (ImGui::Button("Triple Fan", ImVec2(w4, 25))) {
                sound.play(isElectro ? K::CastRainQ : K::CastQ, state.labPan, 0.90f, 1.0f, 0, qPrevFlags);
                sound.play(K::TripleQFan, state.labPan, 0.72f, 1.0f, 0, game::AudioCueFlag::StereoWide);
            }
            ImGui::SameLine();
            if (ImGui::Button("Rebote Q", ImVec2(w4, 25))) {
                sound.play(K::RicochetQ, state.labPan, 0.88f);
            }
            ImGui::SameLine();
            if (ImGui::Button("Solo Impacto", ImVec2(w4, 25))) {
                sound.play(isElectro ? K::ShortCircuitBlast : K::FireballImpact, state.labPan, 0.98f, 1.0f, 0, modeFlag);
            }

            if (ImGui::Button("Hito x5..20", ImVec2(w4, 25))) {
                sound.play(K::StreakMilestone, 0.0f, 0.85f, 1.0f, static_cast<std::int16_t>(std::max(1, state.labStreak / 5)), game::AudioCueFlag::StereoWide);
            }
            ImGui::SameLine();
            if (ImGui::Button("Overdrive x2", ImVec2(w4, 25))) {
                sound.play(K::StreakOverdriveX2, 0.0f, 1.0f, 1.0f, 25, game::AudioCueFlag::StereoWide);
            }
            ImGui::SameLine();
            if (ImGui::Button("Racha Rota", ImVec2(w4, 25))) {
                sound.play(K::StreakBroken, state.labPan, 0.85f, 1.0f, static_cast<std::int16_t>(state.labStreak),
                           static_cast<std::uint8_t>(state.labOverdrivePreview ? game::AudioCueFlag::OverdriveX2 : 0u));
            }
            ImGui::SameLine();
            if (ImGui::Button("Cortocirc.", ImVec2(w4, 25))) {
                sound.play(K::ShortCircuitBlast, state.labPan, 0.95f);
            }

            // 4. E, F, R & Combat Rhythm
            ImGui::SeparatorText("Habilidades E · F · R y Ritmo de Combate");
            if (ImGui::Button("E Shift", ImVec2(w4, 26))) {
                sound.play(K::CastEOrigin, -0.45f, 0.74f);
                sound.play(K::CastEDest, +0.45f, 0.94f);
            }
            ImGui::SameLine();
            if (ImGui::Button("F Flash", ImVec2(w4, 26))) {
                sound.play(K::CastF, state.labPan, 0.98f, 1.0f, 0, game::AudioCueFlag::StereoWide);
            }
            ImGui::SameLine();
            if (ImGui::Button("Near-Miss!", ImVec2(w4, 26))) {
                sound.play(K::NearMissDodge, state.labPan, 0.90f, 1.0f, 0, game::AudioCueFlag::StereoWide);
            }
            ImGui::SameLine();
            if (ImGui::Button("CD Deny", ImVec2(w4, 26))) {
                sound.play(K::CooldownDeny, 0.0f, 0.85f);
            }

            if (ImGui::Button("R Caos", ImVec2(w4, 26))) {
                sound.play(K::CastR, 0.0f, 1.0f, 1.0f, 0, game::AudioCueFlag::StereoWide);
            }
            ImGui::SameLine();
            if (ImGui::Button("R Tormenta", ImVec2(w4, 26))) {
                sound.play(K::CastStormR, 0.0f, 1.0f, 1.0f, 0, game::AudioCueFlag::StereoWide);
            }
            ImGui::SameLine();
            if (ImGui::Button("Vapor Agua", ImVec2(w4, 26))) {
                sound.play(K::WaterSteam, state.labPan, 0.92f);
            }
            ImGui::SameLine();
            if (ImGui::Button("Ulti Wipe", ImVec2(w4, 26))) {
                sound.play(K::UltWipeChoir, 0.0f, 0.86f, 1.0f, 0, game::AudioCueFlag::StereoWide);
            }

            if (ImGui::Button("Ready E", ImVec2(w4, 24))) { sound.play(K::SkillReadyE, 0.0f, 0.85f); }
            ImGui::SameLine();
            if (ImGui::Button("Ready F", ImVec2(w4, 24))) { sound.play(K::SkillReadyF, 0.0f, 0.88f); }
            ImGui::SameLine();
            if (ImGui::Button("Ready R", ImVec2(w4, 24))) { sound.play(K::SkillReadyR, 0.0f, 0.95f, 1.0f, 0, game::AudioCueFlag::StereoWide); }
            ImGui::SameLine();
            if (ImGui::Button("Buff Exp.", ImVec2(w4, 24))) { sound.play(K::BuffExpire, 0.0f, 0.80f); }

            // 5. Boss & Castigo [F] Audition Board
            ImGui::SeparatorText("Jefe · Barrera 300 HP · Castigo [F]");
            if (ImGui::Button("Boss Spawn", ImVec2(w4, 25))) {
                sound.play(K::BossSpawn, 0.0f, 1.0f, 1.0f, 0, game::AudioCueFlag::StereoWide);
            }
            ImGui::SameLine();
            if (ImGui::Button("Telegraph", ImVec2(w4, 25))) {
                sound.play(K::BossTelegraph, state.labPan, 0.90f);
            }
            ImGui::SameLine();
            if (ImGui::Button("Boss Atk", ImVec2(w4, 25))) {
                sound.play(K::BossAttack, state.labPan, 0.92f);
            }
            ImGui::SameLine();
            if (ImGui::Button("Barrera", ImVec2(w4, 25))) {
                sound.play(K::BossBarrierClang, state.labPan, 0.95f);
            }

            if (ImGui::Button("Castigo [F]!", ImVec2(w3, 26))) {
                sound.play(K::CastigoSmite, 0.0f, 1.0f, 1.0f, 0, game::AudioCueFlag::StereoWide);
            }
            ImGui::SameLine();
            if (ImGui::Button("Boss Win!", ImVec2(w3, 26))) {
                sound.play(K::BossDefeated, 0.0f, 1.0f, 1.0f, 0, game::AudioCueFlag::StereoWide);
            }
            ImGui::SameLine();
            if (ImGui::Button("Invocar Boss", ImVec2(w3, 26))) {
                actions.requestSpawnBossPractice = true;
            }

            // 6. Rewards, Coins, Heart, Shield, Movement & UI
            ImGui::SeparatorText("Recompensas · Corazón · Escudo · Mundo · UI");
            if (ImGui::Button("Moneda 1->5", ImVec2(w4, 26))) {
                if (state.labCoinStep < 4) {
                    sound.play(K::CoinStep, state.labPan, 0.85f, 1.0f, static_cast<std::int16_t>(state.labCoinStep), 0);
                    ++state.labCoinStep;
                } else {
                    sound.play(K::CoinArcJackpot, 0.0f, 1.0f, 1.0f, 4, game::AudioCueFlag::StereoWide);
                    state.labCoinStep = 0;
                }
            }
            ImGui::SameLine();
            if (ImGui::Button("Orb Spawn", ImVec2(w4, 26))) { sound.play(K::PickupSpawn, state.labPan, 0.72f); }
            ImGui::SameLine();
            if (ImGui::Button("Escudo Roto", ImVec2(w4, 26))) { sound.play(K::ShieldBreak, 0.0f, 0.96f, 1.0f, 0, game::AudioCueFlag::StereoWide); }
            ImGui::SameLine();
            if (ImGui::Button("Revive!", ImVec2(w4, 26))) { sound.play(K::ReviveExplosion, 0.0f, 0.98f, 1.0f, 0, game::AudioCueFlag::StereoWide); }

            if (ImGui::Button("Tesoro", ImVec2(w5, 24)))  { sound.play(K::PickupTreasure, state.labPan, 0.92f); }
            ImGui::SameLine();
            if (ImGui::Button("Ataque", ImVec2(w5, 24)))  { sound.play(K::PickupAttack, state.labPan, 0.92f); }
            ImGui::SameLine();
            if (ImGui::Button("Control", ImVec2(w5, 24))) { sound.play(K::PickupControl, state.labPan, 0.92f); }
            ImGui::SameLine();
            if (ImGui::Button("Tempo", ImVec2(w5, 24)))   { sound.play(K::PickupTempo, state.labPan, 0.92f); }
            ImGui::SameLine();
            if (ImGui::Button("Corazón", ImVec2(w5, 24))) { sound.play(K::HeartPickup, 0.0f, 1.0f, 1.0f, 0, game::AudioCueFlag::StereoWide); }

            if (ImGui::Button("Heart Spawn", ImVec2(w4, 24))) { sound.play(K::HeartSpawn, state.labPan, 0.90f, 1.0f, 0, game::AudioCueFlag::StereoWide); }
            ImGui::SameLine();
            if (ImGui::Button("Paso Agua", ImVec2(w4, 24)))   { sound.play(K::WaterStep, state.labPan, 0.85f); }
            ImGui::SameLine();
            if (ImGui::Button("Freno X", ImVec2(w4, 24)))     { sound.play(K::StopBrake, 0.0f, 0.85f); }
            ImGui::SameLine();
            if (ImGui::Button("Click Mov", ImVec2(w4, 24)))   { sound.play(K::MoveClick, state.labPan, 0.78f); }

            if (ImGui::Button("Score Tick", ImVec2(w4, 24)))  { sound.play(K::ScoreTallyTick, 0.0f, 0.82f, 1.0f, static_cast<std::int16_t>(state.labStreak % 15), 0); }
            ImGui::SameLine();
            if (ImGui::Button("Récord #1", ImVec2(w4, 24)))   { sound.play(K::NewRecordFanfare, 0.0f, 0.95f, 1.0f, 0, game::AudioCueFlag::StereoWide); }
            ImGui::SameLine();
            if (ImGui::Button("UI Click", ImVec2(w4, 24)))    { sound.play(K::UiClick, 0.0f, 0.85f); }
            ImGui::SameLine();
            if (ImGui::Button("Derrota", ImVec2(w4, 24)))     { sound.play(K::PlayerDefeated, 0.0f, 0.92f); }
        }
        ImGui::End();
    }

    return actions;
}

} // namespace sandshot::ui
