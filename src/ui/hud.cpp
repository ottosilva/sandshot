#include "ui/hud.hpp"

#include <imgui.h>

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>

namespace sandshot::ui {

namespace {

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

void drawFireballIcon(ImDrawList* dl, ImVec2 center, float size, bool ready) {
    const float r = size * 0.24f;
    const float a = ready ? 1.0f : 0.45f;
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
    const float a = ready ? 1.0f : 0.45f;
    const ImU32 auraCol = ImGui::GetColorU32(ImVec4(0.18f, 0.72f, 0.98f, a));
    const ImU32 coreCol = ImGui::GetColorU32(ImVec4(0.76f, 0.96f, 1.00f, a));

    // Ghost trail circle + crisp forward arcane blink chevron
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
    const float a = ready ? 1.0f : 0.45f;
    const ImU32 goldCol = ImGui::GetColorU32(ImVec4(0.98f, 0.86f, 0.14f, a));
    const ImU32 hotCol  = ImGui::GetColorU32(ImVec4(1.00f, 0.99f, 0.82f, a));

    // Iconic LoL-style radiant 4-point golden diamond starburst + secondary diagonal rays
    for (int k = 0; k < 2; ++k) {
        const float rot = (k == 0) ? 0.0f : 0.785398f;
        const float rLong = size * (k == 0 ? 0.40f : 0.25f);
        const float rMid  = size * (k == 0 ? 0.11f : 0.08f);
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
    dl->AddCircleFilled(center, size * 0.12f, hotCol);
}

void drawChaosIcon(ImDrawList* dl, ImVec2 center, float size, bool ready) {
    const float a = ready ? 1.0f : 0.42f;
    const ImU32 ringCol  = ImGui::GetColorU32(ImVec4(0.98f, 0.18f, 0.12f, a));
    const ImU32 flameCol = ImGui::GetColorU32(ImVec4(1.00f, 0.56f, 0.10f, a));
    const ImU32 coreCol  = ImGui::GetColorU32(ImVec4(1.00f, 0.95f, 0.68f, a));

    dl->AddCircle(center, size * 0.34f, ringCol, 24, 2.6f);
    for (int i = 0; i < 8; ++i) {
        const float ang = static_cast<float>(i) * (3.14159265f * 0.25f) + 0.2f;
        const ImVec2 p0{center.x + std::cos(ang) * size * 0.10f, center.y + std::sin(ang) * size * 0.10f};
        const ImVec2 p1{center.x + std::cos(ang) * size * 0.39f, center.y + std::sin(ang) * size * 0.39f};
        dl->AddLine(p0, p1, flameCol, 3.0f);
    }
    dl->AddCircleFilled(center, size * 0.20f, ringCol);
    dl->AddCircleFilled(center, size * 0.13f, flameCol);
    dl->AddCircleFilled(center, size * 0.07f, coreCol);
}

void drawSkillSlot(
    ImDrawList* dl,
    ImVec2 topLeft,
    float boxSize,
    const std::string& keyLabel,
    float cooldownLeft,
    float cooldownMax,
    int iconKind
) {
    const ImVec2 botRight{topLeft.x + boxSize, topLeft.y + boxSize};
    const ImVec2 center{topLeft.x + boxSize * 0.5f, topLeft.y + boxSize * 0.5f};
    const bool ready = cooldownLeft <= 0.001f;

    dl->AddRectFilled({topLeft.x + 2, topLeft.y + 3}, {botRight.x + 2, botRight.y + 3},
                      IM_COL32(0, 0, 0, 160), 4.0f);
    const ImU32 bgCol = (iconKind == 3) ? IM_COL32(42, 14, 18, 242) : IM_COL32(12, 28, 48, 240);
    dl->AddRectFilled(topLeft, botRight, bgCol, 4.0f);

    if (iconKind == 0) drawFireballIcon(dl, center, boxSize, ready);
    else if (iconKind == 1) drawArcaneShiftIcon(dl, center, boxSize, ready);
    else if (iconKind == 2) drawLolFlashIcon(dl, center, boxSize, ready);
    else drawChaosIcon(dl, center, boxSize, ready);

    if (!ready && cooldownMax > 0.001f) {
        const float frac = std::clamp(cooldownLeft / cooldownMax, 0.0f, 1.0f);
        const float sweepH = boxSize * frac;
        dl->AddRectFilled(topLeft, {botRight.x, topLeft.y + sweepH}, IM_COL32(6, 10, 18, 190), 4.0f);

        char cdBuf[16];
        if (cooldownLeft >= 9.95f) std::snprintf(cdBuf, sizeof(cdBuf), "%.0f", std::ceil(cooldownLeft));
        else std::snprintf(cdBuf, sizeof(cdBuf), "%.1f", cooldownLeft);
        const ImVec2 txtSz = ImGui::CalcTextSize(cdBuf);
        const ImVec2 txtPos{center.x - txtSz.x * 0.5f, center.y - txtSz.y * 0.5f};
        dl->AddText({txtPos.x + 1, txtPos.y + 1}, IM_COL32(0, 0, 0, 235), cdBuf);
        dl->AddText(txtPos, IM_COL32(255, 244, 200, 255), cdBuf);
    }

    ImU32 borderCol = ready ? IM_COL32(242, 214, 82, 255) : IM_COL32(105, 118, 138, 220);
    if (iconKind == 3 && ready) borderCol = IM_COL32(255, 128, 66, 255);
    dl->AddRect(topLeft, botRight, borderCol, 4.0f, 0, ready ? 2.4f : 1.5f);

    const std::string shortKey = (keyLabel.size() > 4) ? keyLabel.substr(0, 4) : keyLabel;
    ImFont* font = ImGui::GetFont();
    const float kSize = 13.0f;
    const ImVec2 ksz = font->CalcTextSizeA(kSize, FLT_MAX, 0.0f, shortKey.c_str());
    const float pillW = std::max(20.0f, ksz.x + 8.0f);
    const ImVec2 kbMin{botRight.x - pillW - 2.0f, botRight.y - 19.0f};
    dl->AddRectFilled(kbMin, {botRight.x - 2.0f, botRight.y - 2.0f}, IM_COL32(8, 13, 20, 235), 3.0f);
    dl->AddText(font, kSize, {kbMin.x + (pillW - ksz.x) * 0.5f, kbMin.y + 2.0f},
                ready ? IM_COL32(255, 232, 120, 255) : IM_COL32(150, 160, 175, 220), shortKey.c_str());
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

void drawGoldTopAccent() {
    ImDrawList* wdl = ImGui::GetWindowDrawList();
    const ImVec2 wMin = ImGui::GetWindowPos();
    const ImVec2 wSz  = ImGui::GetWindowSize();
    wdl->AddRectFilledMultiColor(
        {wMin.x + 12.0f, wMin.y + 3.0f},
        {wMin.x + wSz.x - 12.0f, wMin.y + 6.0f},
        IM_COL32(235, 130, 35, 0),
        IM_COL32(255, 215, 85, 255),
        IM_COL32(255, 215, 85, 255),
        IM_COL32(235, 130, 35, 0)
    );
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
            ImGui::TableSetupColumn("Action", ImGuiTableColumnFlags_WidthFixed, 118.0f);
            ImGui::TableNextRow();

            ImGui::TableSetColumnIndex(0);
            ImGui::AlignTextToFramePadding();
            ImGui::TextColored(ImVec4(0.70f, 0.78f, 0.86f, 0.92f), "Jugador:");
            ImGui::SameLine(0.0f, 6.0f);
            ImGui::TextColored(ImVec4(1.00f, 0.88f, 0.42f, 1.0f), "%s",
                               state.activeAlias.empty() ? "Jugador" : state.activeAlias.c_str());

            ImGui::TableSetColumnIndex(1);
            std::string changeLabel = std::string("Cambiar alias##") + idTag;
            ImGui::PushStyleColor(ImGuiCol_Button, ImVec4(0.15f, 0.24f, 0.36f, 0.95f));
            ImGui::PushStyleColor(ImGuiCol_ButtonHovered, ImVec4(0.23f, 0.36f, 0.54f, 1.0f));
            if (ImGui::Button(changeLabel.c_str(), ImVec2(-1.0f, 28.0f))) {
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
            if (ImGui::Button(reassignLabel.c_str(), ImVec2(-1.0f, 28.0f))) {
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
    const bool saveClicked = ImGui::Button((std::string("Guardar##save_") + idTag).c_str(), ImVec2(halfW, 30.0f));
    ImGui::PopStyleColor(2);

    ImGui::SameLine(0.0f, 8.0f);
    if (ImGui::Button((std::string("Cancelar##cancel_") + idTag).c_str(), ImVec2(halfW, 30.0f))) {
        state.editingAlias = false;
        state.aliasError.clear();
    }

    if (enterPressed || saveClicked) {
        const std::string clean = core::ScoreDb::sanitizeAlias(state.aliasDraft);
        if (clean.empty()) {
            state.aliasError = "Ingresa un alias valido (al menos 1 caracter).";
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

    const float filterW = (ImGui::GetContentRegionAvail().x - 18.0f) / 4.0f;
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
    filterBtn("FACIL##lf_0",      0, ImVec4(0.16f, 0.58f, 0.32f, 1.0f));
    ImGui::SameLine(0.0f, 6.0f);
    filterBtn("MEDIO##lf_1",      1, ImVec4(0.84f, 0.54f, 0.10f, 1.0f));
    ImGui::SameLine(0.0f, 6.0f);
    filterBtn("DIFICIL##lf_2",    2, ImVec4(0.78f, 0.18f, 0.18f, 1.0f));

    ImGui::Spacing();
    ImGui::Separator();
    ImGui::Spacing();

    if (state.topScores.empty()) {
        ImGui::Spacing();
        drawCenteredText(ImGui::GetFont(), 16.0f, "Aun no hay puntajes registrados.", ImVec4(0.72f, 0.78f, 0.85f, 0.90f));
        drawCenteredText(ImGui::GetFont(), 14.0f, "Termina una partida para entrar al Top 10!", ImVec4(0.56f, 0.72f, 0.86f, 0.85f));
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
                }
                ImGui::TextColored(diffCol, "%s", game::difficultyLabel(entry.difficulty));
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

} // namespace

HudActions drawGameHudAndProfiler(
    game::ArenaWorld& world,
    const vk::VulkanEngine& engine,
    vk::SimTuning& tuning,
    core::UserSettings& settings,
    HudState& state
) {
    HudActions actions{};
    const ImGuiIO& io = ImGui::GetIO();
    const ImVec2 disp = io.DisplaySize;
    // Draw gameplay HUD on BackgroundDrawList so menus/modals ALWAYS sit crisply ABOVE it with zero dimming!
    ImDrawList* bgDl = ImGui::GetBackgroundDrawList();
    const auto& p = world.player();
    const auto& cfg = world.config();
    ImFont* titleFont = getTitleFont();

    // --- 1. Gameplay HUD (hidden behind clean title screen until first start, visible while playing) ---
    if (!state.showMainMenu || state.hasStartedOnce) {
        // Top-center Score Counter
        char scoreBuf[32];
        std::snprintf(scoreBuf, sizeof(scoreBuf), "%u", world.score());
        const float scorePx = 46.0f;
        const ImVec2 sz = titleFont->CalcTextSizeA(scorePx, FLT_MAX, 0.0f, scoreBuf);
        const ImVec2 pos{disp.x * 0.5f - sz.x * 0.5f, 12.0f};
        bgDl->AddText(titleFont, scorePx, {pos.x + 2.0f, pos.y + 3.0f}, IM_COL32(0, 0, 0, 220), scoreBuf);
        bgDl->AddText(titleFont, scorePx, pos, IM_COL32(252, 250, 244, 255), scoreBuf);

        char timeBuf[24];
        formatDuration(world.survivalTime(), timeBuf, sizeof(timeBuf));

        char subBuf[128];
        const char* aliasShown = state.activeAlias.empty() ? "Jugador" : state.activeAlias.c_str();
        if (world.bestScore() > 0) {
            std::snprintf(subBuf, sizeof(subBuf), "%s   |   %s   |   %s   |   MEJOR %u",
                          aliasShown, timeBuf, game::difficultyLabel(world.difficulty()), world.bestScore());
        } else {
            std::snprintf(subBuf, sizeof(subBuf), "%s   |   %s   |   %s",
                          aliasShown, timeBuf, game::difficultyLabel(world.difficulty()));
        }
        ImFont* uiFont = ImGui::GetFont();
        const ImVec2 bsz = uiFont->CalcTextSizeA(14.0f, FLT_MAX, 0.0f, subBuf);
        const ImVec2 bpos{disp.x * 0.5f - bsz.x * 0.5f, pos.y + sz.y - 2.0f};
        bgDl->AddText(uiFont, 14.0f, {bpos.x + 1, bpos.y + 1}, IM_COL32(0, 0, 0, 200), subBuf);
        bgDl->AddText(uiFont, 14.0f, bpos, IM_COL32(244, 212, 108, 240), subBuf);

        // Heart Milestone / Extra Lives Status Pill right under score!
        {
            char statusBuf[112];
            ImU32 statusCol = IM_COL32(220, 225, 232, 220);
            ImU32 pillBg    = IM_COL32(10, 16, 26, 175);
            const std::uint32_t nextH = world.nextHeartScore();
            if (world.heartPickup().active) {
                if (world.extraLives() > 0) {
                    std::snprintf(statusBuf, sizeof(statusBuf), "CORAZON EN LA ARENA!  |  Vidas extra: x%d", world.extraLives());
                } else {
                    std::snprintf(statusBuf, sizeof(statusBuf), "CORAZON EN LA ARENA! Recogelo para ganar 1 vida");
                }
                statusCol = IM_COL32(255, 115, 140, 255);
                pillBg    = IM_COL32(52, 12, 22, 215);
            } else if (world.extraLives() > 0) {
                std::snprintf(statusBuf, sizeof(statusBuf), "VIDAS EXTRA: x%d  |  Proximo Corazon: %u / %u",
                              world.extraLives(), world.score(), nextH);
                statusCol = IM_COL32(255, 92, 128, 255);
                pillBg    = IM_COL32(42, 10, 20, 205);
            } else {
                std::snprintf(statusBuf, sizeof(statusBuf), "Proximo Corazon a los %u pts  (%u / %u)",
                              nextH, std::min(world.score(), nextH), nextH);
                statusCol = IM_COL32(225, 180, 188, 215);
            }
            const ImVec2 stSz = uiFont->CalcTextSizeA(14.0f, FLT_MAX, 0.0f, statusBuf);
            const ImVec2 stPos{disp.x * 0.5f - stSz.x * 0.5f, bpos.y + 20.0f};
            bgDl->AddRectFilled({stPos.x - 10, stPos.y - 3}, {stPos.x + stSz.x + 10, stPos.y + stSz.y + 3}, pillBg, 6.0f);
            bgDl->AddText(uiFont, 14.0f, stPos, statusCol, statusBuf);
        }

        // High-Contrast Screen-Space Heart Locator (immune to bright terrain / bloom!)
        if (world.heartPickup().active && !state.showMainMenu) {
            const float tNow = static_cast<float>(ImGui::GetTime());
            const float bobPx = std::sin(tNow * 6.5f) * 6.0f;
            const auto hTop = engine.arenaToScreen(world.heartPickup().pos, 34.0f, cfg.width, cfg.height);
            const auto hBase = engine.arenaToScreen(world.heartPickup().pos, 6.0f, cfg.width, cfg.height);

            // 1. Crisp pulsing black+crimson target ring around the Heart
            const float cyc = std::fmod(tNow * 1.15f, 1.0f);
            const float ringR = 22.0f + cyc * 32.0f;
            const int ringA = static_cast<int>((1.0f - cyc) * 235.0f);
            bgDl->AddCircle({hBase.x, hBase.y}, ringR + 1.5f, IM_COL32(8, 4, 12, ringA), 32, 4.0f);
            bgDl->AddCircle({hBase.x, hBase.y}, ringR,        IM_COL32(255, 36, 92, ringA), 32, 2.2f);

            // 2. Floating dark-obsidian badge + bold downward crimson arrow right over the Heart
            const char* tag = "VIDA EXTRA";
            const ImVec2 tsz = uiFont->CalcTextSizeA(14.0f, FLT_MAX, 0.0f, tag);
            const ImVec2 badgeC{hTop.x, hTop.y - 26.0f + bobPx};
            const ImVec2 bMin{badgeC.x - tsz.x * 0.5f - 10.0f, badgeC.y - tsz.y * 0.5f - 4.0f};
            const ImVec2 bMax{badgeC.x + tsz.x * 0.5f + 10.0f, badgeC.y + tsz.y * 0.5f + 4.0f};
            bgDl->AddRectFilled(bMin, bMax, IM_COL32(14, 6, 20, 238), 6.0f);
            bgDl->AddRect(bMin, bMax, IM_COL32(255, 48, 102, 255), 6.0f, 0, 2.2f);
            bgDl->AddText(uiFont, 14.0f, {badgeC.x - tsz.x * 0.5f, badgeC.y - tsz.y * 0.5f},
                          IM_COL32(255, 236, 150, 255), tag);

            // Bold downward pointer chevron below badge
            const ImVec2 tip{hTop.x, bMax.y + 12.0f};
            const ImVec2 lPt{hTop.x - 9.0f, bMax.y + 2.0f};
            const ImVec2 rPt{hTop.x + 9.0f, bMax.y + 2.0f};
            bgDl->AddTriangleFilled({lPt.x - 2, lPt.y - 1}, {rPt.x + 2, rPt.y - 1}, {tip.x, tip.y + 2.5f}, IM_COL32(8, 4, 12, 245));
            bgDl->AddTriangleFilled(lPt, rPt, tip, IM_COL32(255, 42, 98, 255));

            // 3. Orbiting crimson compass pointer around the Player pointing straight to the Heart!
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
                    bgDl->AddTriangleFilled(aTip, aL, aR, IM_COL32(255, 38, 94, 255));
                }
            }
        }

        // Bottom-center 4-Skill Ability Bar (Q, E, F Flash LoL, R Chaos)
        const float boxSize = std::clamp(disp.y * 0.088f, 58.0f, 78.0f);
        const float gap = 12.0f;
        const float totalW = boxSize * 4.0f + gap * 3.0f;
        const float startX = disp.x * 0.5f - totalW * 0.5f;
        const float y = disp.y - boxSize - 18.0f;

        // Revive safety invulnerability countdown bar directly above ability bar!
        if (p.invulnTimer > 0.22f) {
            constexpr float maxBar = 1.65f;
            const float frac = std::clamp(p.invulnTimer / maxBar, 0.0f, 1.0f);
            const float barW = 210.0f;
            const float barH = 16.0f;
            const ImVec2 bMin{disp.x * 0.5f - barW * 0.5f, y - 28.0f};
            bgDl->AddRectFilled(bMin, {bMin.x + barW, bMin.y + barH}, IM_COL32(8, 16, 28, 210), 6.0f);
            bgDl->AddRectFilled(bMin, {bMin.x + barW * frac, bMin.y + barH}, IM_COL32(72, 224, 255, 235), 6.0f);
            bgDl->AddRect(bMin, {bMin.x + barW, bMin.y + barH}, IM_COL32(255, 235, 130, 230), 6.0f, 0, 1.4f);
            char invBuf[32];
            std::snprintf(invBuf, sizeof(invBuf), "INVULNERABLE %.1fs", p.invulnTimer);
            const ImVec2 isz = uiFont->CalcTextSizeA(13.0f, FLT_MAX, 0.0f, invBuf);
            bgDl->AddText(uiFont, 13.0f, {disp.x * 0.5f - isz.x * 0.5f, bMin.y + 1.0f}, IM_COL32(10, 14, 22, 255), invBuf);
        }

        drawSkillSlot(bgDl, {startX, y}, boxSize, core::KeyBindings::keyName(settings.keys.castQ), p.qCooldownLeft, cfg.qCooldown, 0);
        drawSkillSlot(bgDl, {startX + boxSize + gap, y}, boxSize, core::KeyBindings::keyName(settings.keys.castE), p.eCooldownLeft, cfg.eCooldown, 1);
        drawSkillSlot(bgDl, {startX + (boxSize + gap) * 2.0f, y}, boxSize, core::KeyBindings::keyName(settings.keys.castF), p.fCooldownLeft, cfg.fCooldown, 2);
        drawSkillSlot(bgDl, {startX + (boxSize + gap) * 3.0f, y}, boxSize, core::KeyBindings::keyName(settings.keys.castR), p.rCooldownLeft, world.activeRCooldownMax(), 3);

        // Subtle FPS chip top-right
        const auto& t = engine.gpuTimings();
        char perfChip[96];
        std::snprintf(perfChip, sizeof(perfChip), "%.0f FPS  |  GPU %.1f ms", state.fpsSmoothed, t.totalGpuMs);
        const ImVec2 psz = uiFont->CalcTextSizeA(14.0f, FLT_MAX, 0.0f, perfChip);
        const ImVec2 ppos{disp.x - psz.x - 16.0f, 14.0f};
        bgDl->AddRectFilled({ppos.x - 9, ppos.y - 4}, {disp.x - 7, ppos.y + psz.y + 4}, IM_COL32(8, 13, 20, 175), 6.0f);
        bgDl->AddText(uiFont, 14.0f, ppos, IM_COL32(150, 240, 198, 240), perfChip);
    }

    // Clickable Top-Left Menu button while actively playing
    if (!state.showMainMenu) {
        ImGui::SetNextWindowPos({12.0f, 10.0f}, ImGuiCond_Always);
        ImGuiWindowFlags pillFlags = ImGuiWindowFlags_NoDecoration | ImGuiWindowFlags_AlwaysAutoResize |
                                     ImGuiWindowFlags_NoMove | ImGuiWindowFlags_NoSavedSettings |
                                     ImGuiWindowFlags_NoBackground;
        ImGui::PushStyleVar(ImGuiStyleVar_WindowPadding, ImVec2(0, 0));
        if (ImGui::Begin("##TopLeftMenu", nullptr, pillFlags)) {
            ImGui::PushStyleColor(ImGuiCol_Button, ImVec4(0.06f, 0.10f, 0.16f, 0.80f));
            ImGui::PushStyleColor(ImGuiCol_ButtonHovered, ImVec4(0.16f, 0.26f, 0.40f, 0.96f));
            if (ImGui::Button("MENU  [ESC]", ImVec2(118.0f, 30.0f))) {
                state.showMainMenu = true;
                state.menuScreen = MenuScreen::Main;
                state.showGameOverLeaderboard = false;
                state.editingAlias = false;
            }
            ImGui::PopStyleColor(2);
        }
        ImGui::End();
        ImGui::PopStyleVar();
    }

    // --- 2. Sleek Game Menu (drawn cleanly ABOVE the softly dimmed background, NEVER covered by a dark veil!) ---
    if (state.showMainMenu) {
        bgDl->AddRectFilled({0.0f, 0.0f}, disp, IM_COL32(5, 10, 16, 108));

        ImGui::SetNextWindowPos({disp.x * 0.5f, disp.y * 0.50f}, ImGuiCond_Always, {0.5f, 0.5f});
        float winW = 400.0f;
        if (!state.needsInitialAlias) {
            if (state.menuScreen == MenuScreen::Settings) winW = 470.0f;
            else if (state.menuScreen == MenuScreen::Leaderboard) winW = 560.0f;
        }
        ImGui::SetNextWindowSize({winW, 0.0f}, ImGuiCond_Always);
        ImGui::SetNextWindowSizeConstraints(ImVec2(winW, 0.0f), ImVec2(winW, std::max(320.0f, disp.y - 36.0f)));
        ImGui::SetNextWindowBgAlpha(0.95f);
        ImGuiWindowFlags menuFlags = ImGuiWindowFlags_NoTitleBar | ImGuiWindowFlags_NoResize |
                                     ImGuiWindowFlags_NoCollapse | ImGuiWindowFlags_NoMove |
                                     ImGuiWindowFlags_NoSavedSettings;

        if (ImGui::Begin("##SandshotGameMenu", nullptr, menuFlags)) {
            drawGoldTopAccent();

            if (state.needsInitialAlias) {
                // === FIRST-LAUNCH ALIAS SETUP SCREEN ===
                ImGui::Spacing();
                drawCenteredText(titleFont, 44.0f, "SANDSHOT", ImVec4(1.00f, 0.84f, 0.34f, 1.0f));
                drawCenteredText(ImGui::GetFont(), 14.0f, "2.5D PIXEL-VOXEL ARENA", ImVec4(0.56f, 0.78f, 0.94f, 0.92f));
                ImGui::Spacing();
                ImGui::Separator();
                ImGui::Spacing();

                drawCenteredText(ImGui::GetFont(), 17.0f, "INGRESA TU ALIAS", ImVec4(1.00f, 0.92f, 0.62f, 1.0f));
                drawCenteredText(ImGui::GetFont(), 13.0f, "Se guardara para tus proximas partidas.", ImVec4(0.70f, 0.78f, 0.86f, 0.90f));
                drawCenteredText(ImGui::GetFont(), 13.0f, "Podras cambiarlo luego si juega otra persona.", ImVec4(0.70f, 0.78f, 0.86f, 0.90f));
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
                    ImGui::PushFont(ImGui::GetFont(), 13.0f);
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
                // === CLEAN MAIN GAME MENU ===
                ImGui::Spacing();
                drawCenteredText(titleFont, 44.0f, "SANDSHOT", ImVec4(1.00f, 0.84f, 0.34f, 1.0f));
                drawCenteredText(ImGui::GetFont(), 14.0f, "2.5D PIXEL-VOXEL ARENA", ImVec4(0.56f, 0.78f, 0.94f, 0.92f));
                ImGui::Spacing();
                ImGui::Separator();
                ImGui::Spacing();

                // Active player alias row + inline editor for switching players
                drawInlineAliasSection(state, actions, "menu", false);

                ImGui::Spacing();
                ImGui::Separator();
                ImGui::Spacing();

                // Clean 3-button Difficulty Selector
                drawCenteredText(ImGui::GetFont(), 14.0f, "DIFICULTAD", ImVec4(0.76f, 0.82f, 0.88f, 0.88f));
                ImGui::Spacing();
                const float btnW = (ImGui::GetContentRegionAvail().x - 16.0f) / 3.0f;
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

                diffBtn("FACIL",   game::Difficulty::Easy,   ImVec4(0.16f, 0.58f, 0.32f, 1.0f), ImVec4(0.20f, 0.68f, 0.38f, 1.0f));
                ImGui::SameLine(0.0f, 8.0f);
                diffBtn("MEDIO",   game::Difficulty::Medium, ImVec4(0.84f, 0.54f, 0.10f, 1.0f), ImVec4(0.94f, 0.64f, 0.16f, 1.0f));
                ImGui::SameLine(0.0f, 8.0f);
                diffBtn("DIFICIL", game::Difficulty::Hard,   ImVec4(0.78f, 0.18f, 0.18f, 1.0f), ImVec4(0.90f, 0.24f, 0.24f, 1.0f));

                ImGui::Spacing();
                ImGui::Spacing();

                // Hero PLAY / RESUME button
                ImGui::PushStyleColor(ImGuiCol_Button,        ImVec4(0.16f, 0.56f, 0.82f, 1.0f));
                ImGui::PushStyleColor(ImGuiCol_ButtonHovered, ImVec4(0.24f, 0.66f, 0.92f, 1.0f));
                ImGui::PushStyleColor(ImGuiCol_ButtonActive,  ImVec4(0.12f, 0.48f, 0.72f, 1.0f));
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
                    state.menuScreen = MenuScreen::Settings;
                    state.editingAlias = false;
                    state.rebinding = RebindAction::None;
                }

                ImGui::Spacing();
                ImGui::PushStyleColor(ImGuiCol_Button,        ImVec4(0.68f, 0.16f, 0.18f, 0.96f));
                ImGui::PushStyleColor(ImGuiCol_ButtonHovered, ImVec4(0.84f, 0.22f, 0.24f, 1.00f));
                ImGui::PushStyleColor(ImGuiCol_ButtonActive,  ImVec4(0.56f, 0.12f, 0.14f, 1.00f));
                if (ImGui::Button("SALIR DEL JUEGO", ImVec2(-1.0f, 40.0f))) {
                    actions.requestQuit = true;
                }
                ImGui::PopStyleColor(3);

                ImGui::Spacing();
                drawCenteredText(ImGui::GetFont(), 13.0f, "WASD o Click der.: Mover  |  Q/E/F/R  |  F1: Profiler", ImVec4(0.62f, 0.70f, 0.78f, 0.78f));
            } else if (state.menuScreen == MenuScreen::Leaderboard) {
                // === TOP 10 LEADERBOARD SUBMENU ===
                if (drawLeaderboardContent(state, actions, titleFont, "<  VOLVER AL MENU")) {
                    state.menuScreen = MenuScreen::Main;
                }
            } else {
                // === CLEAN SETTINGS & KEYBINDS SUBMENU ===
                drawCenteredText(titleFont, 26.0f, "CONTROLES Y AJUSTES", ImVec4(1.00f, 0.84f, 0.34f, 1.0f));
                ImGui::Spacing();
                ImGui::Separator();
                ImGui::Spacing();

                drawCenteredText(ImGui::GetFont(), 13.0f, "Movimiento: WASD (suelta para frenar) o Click Derecho", ImVec4(0.66f, 0.82f, 0.94f, 0.92f));
                ImGui::Spacing();

                if (ImGui::BeginTable("##Keybinds", 2, ImGuiTableFlags_SizingStretchProp)) {
                    ImGui::TableSetupColumn("Accion", ImGuiTableColumnFlags_WidthStretch);
                    ImGui::TableSetupColumn("Tecla", ImGuiTableColumnFlags_WidthFixed, 154.0f);

                    drawRebindRow("Bola de Fuego",          settings.keys.castQ,          RebindAction::CastQ,          state);
                    drawRebindRow("Destello Arcano",        settings.keys.castE,          RebindAction::CastE,          state);
                    drawRebindRow("Flash Instantaneo (LoL)",settings.keys.castF,          RebindAction::CastF,          state);
                    drawRebindRow("Caos Ultimate (30s)",    settings.keys.castR,          RebindAction::CastR,          state);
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

                // Graphics / Low-Spec Resolution Preset Selector (accessible to everyone!)
                drawCenteredText(ImGui::GetFont(), 14.0f, "GRAFICOS Y RESOLUCION", ImVec4(0.76f, 0.82f, 0.88f, 0.90f));
                ImGui::Spacing();
                const float qGap = 5.0f;
                const float qBtnW = (ImGui::GetContentRegionAvail().x - qGap * 4.0f) / 5.0f;
                ImGui::PushFont(ImGui::GetFont(), 14.0f);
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
                    std::snprintf(qInfo, sizeof(qInfo), "%ux%u  |  Fluido %ux%u  |  %uk part.",
                                  qp.simWidth, qp.simHeight, qp.fluidWidth, qp.fluidHeight, qp.particleCount / 1000u);
                    drawCenteredText(ImGui::GetFont(), 13.0f, qInfo, ImVec4(0.62f, 0.78f, 0.90f, 0.88f));
                }

                ImGui::Spacing();
                ImGui::Separator();
                ImGui::Spacing();

                int volPct = static_cast<int>(std::round(settings.masterVolume * 100.0f));
                if (ImGui::SliderInt("Volumen", &volPct, 0, 130, "%d%%")) {
                    settings.masterVolume = static_cast<float>(volPct) * 0.01f;
                    actions.settingsChanged = true;
                }
                if (ImGui::Checkbox("Silenciar", &settings.audioMuted)) {
                    actions.settingsChanged = true;
                }
                ImGui::SameLine(205.0f);
                if (ImGui::Checkbox("Pantalla Completa [F11]", &settings.fullscreen)) {
                    actions.fullscreenChanged = true;
                    actions.settingsChanged = true;
                }

                ImGui::Spacing();
                ImGui::PushStyleColor(ImGuiCol_Button, ImVec4(0.16f, 0.48f, 0.72f, 1.0f));
                if (ImGui::Button("<  VOLVER AL MENU", ImVec2(-1.0f, 40.0f))) {
                    state.menuScreen = MenuScreen::Main;
                    state.rebinding = RebindAction::None;
                }
                ImGui::PopStyleColor();
            }
        }
        ImGui::End();
    }

    // --- 3. Game Over Overlay (with alias switching & Top 10 access) ---
    if (!world.isAlive() && !state.showMainMenu) {
        bgDl->AddRectFilled({0.0f, 0.0f}, disp, IM_COL32(18, 4, 6, 110));
        ImGui::SetNextWindowPos({disp.x * 0.5f, disp.y * 0.48f}, ImGuiCond_Always, {0.5f, 0.5f});
        const float goWinW = state.showGameOverLeaderboard ? 560.0f : 400.0f;
        ImGui::SetNextWindowSize({goWinW, 0.0f}, ImGuiCond_Always);
        ImGui::SetNextWindowSizeConstraints(ImVec2(goWinW, 0.0f), ImVec2(goWinW, std::max(320.0f, disp.y - 36.0f)));
        ImGui::SetNextWindowBgAlpha(0.95f);
        ImGuiWindowFlags flags = ImGuiWindowFlags_NoTitleBar | ImGuiWindowFlags_NoResize |
                                 ImGuiWindowFlags_NoMove | ImGuiWindowFlags_NoSavedSettings;
        if (ImGui::Begin("##GameOver", nullptr, flags)) {
            drawGoldTopAccent();

            if (state.showGameOverLeaderboard) {
                if (drawLeaderboardContent(state, actions, titleFont, "<  VOLVER A RESULTADOS")) {
                    state.showGameOverLeaderboard = false;
                }
            } else {
                drawCenteredText(titleFont, 34.0f, "DERROTADO", ImVec4(1.0f, 0.34f, 0.24f, 1.0f));

                if (state.lastRunWasPractice) {
                    drawCenteredText(ImGui::GetFont(), 13.5f, "Modo practica (no guardado en ranking)",
                                     ImVec4(0.76f, 0.72f, 0.62f, 0.92f));
                } else if (state.lastRunWasNewBest) {
                    drawCenteredText(ImGui::GetFont(), 15.0f, "NUEVO RECORD GLOBAL! (#1)",
                                     ImVec4(1.00f, 0.86f, 0.30f, 1.0f));
                } else if (world.score() > 0 && state.lastSavedRunRank >= 1 && state.lastSavedRunRank <= 10) {
                    char rankBadge[64];
                    std::snprintf(rankBadge, sizeof(rankBadge), "ENTRASTE AL TOP 10!  (Puesto #%d)", state.lastSavedRunRank);
                    drawCenteredText(ImGui::GetFont(), 15.0f, rankBadge, ImVec4(0.45f, 0.92f, 1.00f, 1.0f));
                }

                ImGui::Spacing();
                ImGui::Separator();
                ImGui::Spacing();

                char timeBuf[24];
                formatDuration(world.survivalTime(), timeBuf, sizeof(timeBuf));
                char stats[128];
                std::snprintf(stats, sizeof(stats), "Puntuacion: %u   |   Tiempo: %s", world.score(), timeBuf);
                drawCenteredText(ImGui::GetFont(), 18.0f, stats, ImVec4(1.0f, 0.96f, 0.85f, 1.0f));
                std::snprintf(stats, sizeof(stats), "%s  |  Mejor: %u",
                              game::difficultyLabel(world.difficulty()), world.bestScore());
                drawCenteredText(ImGui::GetFont(), 14.5f, stats, ImVec4(0.76f, 0.82f, 0.88f, 0.92f));

                ImGui::Spacing();
                ImGui::Separator();
                ImGui::Spacing();

                // Change alias right after finishing a match (for next player or to fix this run's alias)
                drawInlineAliasSection(state, actions, "gameover", !state.lastRunWasPractice);

                ImGui::Spacing();
                ImGui::Spacing();

                ImGui::PushStyleColor(ImGuiCol_Button, ImVec4(0.16f, 0.56f, 0.82f, 1.0f));
                ImGui::PushStyleColor(ImGuiCol_ButtonHovered, ImVec4(0.24f, 0.66f, 0.92f, 1.0f));
                if (ImGui::Button("JUGAR DE NUEVO  [SPACE]", ImVec2(-1.0f, 44.0f))) {
                    state.editingAlias = false;
                    actions.requestRestart = true;
                }
                ImGui::PopStyleColor(2);

                ImGui::PushStyleColor(ImGuiCol_Button,        ImVec4(0.32f, 0.24f, 0.08f, 0.96f));
                ImGui::PushStyleColor(ImGuiCol_ButtonHovered, ImVec4(0.48f, 0.36f, 0.12f, 1.00f));
                ImGui::PushStyleColor(ImGuiCol_Text,          ImVec4(1.00f, 0.90f, 0.52f, 1.00f));
                if (ImGui::Button("RANKING TOP 10", ImVec2(-1.0f, 36.0f))) {
                    state.editingAlias = false;
                    state.showGameOverLeaderboard = true;
                }
                ImGui::PopStyleColor(3);

                if (ImGui::Button("MENU  [ESC]", ImVec2(-1.0f, 34.0f))) {
                    state.editingAlias = false;
                    state.showGameOverLeaderboard = false;
                    state.showMainMenu = true;
                    state.menuScreen = MenuScreen::Main;
                }
                ImGui::PushStyleColor(ImGuiCol_Button, ImVec4(0.68f, 0.16f, 0.18f, 0.96f));
                if (ImGui::Button("SALIR DEL JUEGO", ImVec2(-1.0f, 34.0f))) {
                    actions.requestQuit = true;
                }
                ImGui::PopStyleColor();
            }
        }
        ImGui::End();
    }

    // --- 4. Collapsible Vulkan GPU Profiler & Tuning Drawer (F1 / Tab) ---
    if (state.showProfilerPanel) {
        ImGui::SetNextWindowPos({14.0f, 52.0f}, ImGuiCond_FirstUseEver);
        ImGui::SetNextWindowSize({375.0f, 0.0f}, ImGuiCond_FirstUseEver);
        if (ImGui::Begin("Sandshot - Vulkan GPU Profiler [F1]", &state.showProfilerPanel)) {
            const auto& t = engine.gpuTimings();
            ImGui::TextColored(ImVec4(0.45f, 0.95f, 0.74f, 1.0f), "%s", engine.gpuName().c_str());
            ImGui::Text("FPS: %.1f (%.2f ms CPU) | GPU: %.2f ms", state.fpsSmoothed, state.frameMsSmoothed, t.totalGpuMs);
            ImGui::Text("Grid: %ux%u (%.2fM cells) | Fluid: %ux%u",
                        engine.simWidth(), engine.simHeight(),
                        static_cast<double>(engine.simWidth()) * engine.simHeight() / 1e6,
                        engine.fluidWidth(), engine.fluidHeight());
            ImGui::Text("NPCs: %zu | Agua: %.0f%% | ValErr: %u",
                        world.npcs().size(), world.waterFillFraction() * 100.0f, engine.validationErrors());

            ImGui::SeparatorText("Vulkan Timestamp Queries (ms)");
            auto passBar = [&](const char* label, float ms) {
                char ov[32];
                std::snprintf(ov, sizeof(ov), "%.3f ms", ms);
                const float frac = std::clamp(ms / 8.0f, 0.0f, 1.0f);
                ImGui::ProgressBar(frac, ImVec2(140.0f, 0.0f), ov);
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
        }
        ImGui::End();
    }

    return actions;
}

} // namespace sandshot::ui
