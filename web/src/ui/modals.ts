import { ScoreEntry, ScoreStore, sanitizeAlias } from "../core/scoreStore";
import { QualityPreset, UserSettings, defaultKeyBindings, keyCodeLabel } from "../core/settings";
import { Difficulty, FinalScoreBreakdown, GameMode, difficultyLabel, gameModeLabel } from "../game/types";
import { formatDuration } from "./hudCanvas";

export type MenuScreen = "main" | "settings" | "leaderboard";
export type RebindAction = "castQ" | "castE" | "castF" | "castR" | "stopMove" | "toggleMute" | null;

export interface ModalCallbacks {
  onStartOrResume: () => void;
  onNewGame: () => void;
  onDifficultyChange: (d: Difficulty) => void;
  onGameModeChange: (m: GameMode) => void;
  onSettingsChange: () => void;
  onQualityChange: (q: QualityPreset) => void;
  onAliasChange: (alias: string) => void;
  onReassignLastRun: (alias: string) => void;
  onToggleFullscreen: () => void;
  onLeaderboardFilterChange: (filter: number) => void;
  onLeaderboardModeFilterChange: (modeFilter: number) => void;
  onUiClick?: () => void;
}

export interface ModalRenderState {
  showMainMenu: boolean;
  needsInitialAlias: boolean;
  hasStartedOnce: boolean;
  menuScreen: MenuScreen;
  gameOver: boolean;
  victory: boolean;
  showGameOverLeaderboard: boolean;
  activeAlias: string;
  recentAliases: string[];
  lastSavedRunId: string;
  lastSavedRunAlias: string;
  lastSavedRunRank: number;
  lastSavedRunIsRecord: boolean;
  leaderboardFilter: number;
  leaderboardModeFilter: number;
  topScores: ScoreEntry[];
  sharedLeaderboard: boolean;
  settings: UserSettings;
  rebinding: RebindAction;
  survivalTime: number;
  difficulty: Difficulty;
  gameMode: GameMode;
  bestScore: number;
  breakdown: FinalScoreBreakdown | null;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch] || ch));
}

function diffClass(d: Difficulty): string {
  if (d === Difficulty.Easy) return "diff-easy";
  if (d === Difficulty.Hard) return "diff-hard";
  if (d === Difficulty.Hardcore) return "diff-hardcore";
  return "diff-med";
}

export class ModalManager {
  private root: HTMLElement;
  private cb: ModalCallbacks;
  private editingAlias = false;
  private aliasError = "";
  private lastRenderKey = "";

  constructor(root: HTMLElement, cb: ModalCallbacks) {
    this.root = root;
    this.cb = cb;
  }

  resetAliasEdit(): void {
    this.editingAlias = false;
    this.aliasError = "";
    this.lastRenderKey = "";
  }

  invalidate(): void {
    this.lastRenderKey = "";
  }

  render(st: ModalRenderState): void {
    const visible = st.showMainMenu || st.gameOver;
    if (!visible) {
      if (this.lastRenderKey !== "hidden") {
        this.root.innerHTML = "";
        this.root.className = "";
        this.lastRenderKey = "hidden";
      }
      return;
    }

    const renderKey = JSON.stringify({
      m: st.showMainMenu,
      init: st.needsInitialAlias,
      started: st.hasStartedOnce,
      scr: st.menuScreen,
      go: st.gameOver,
      vic: st.victory,
      golb: st.showGameOverLeaderboard,
      al: st.activeAlias,
      rec: st.recentAliases,
      edit: this.editingAlias,
      err: this.aliasError,
      rid: st.lastSavedRunId,
      ral: st.lastSavedRunAlias,
      rrk: st.lastSavedRunRank,
      rrc: st.lastSavedRunIsRecord,
      lf: st.leaderboardFilter,
      lmf: st.leaderboardModeFilter,
      gm: st.gameMode,
      ts: st.topScores.map((s) => `${s.id}:${s.alias}:${s.score}`),
      sh: st.sharedLeaderboard,
      set: st.settings,
      rb: st.rebinding,
      bk: st.breakdown,
    });
    if (renderKey === this.lastRenderKey) return;
    this.lastRenderKey = renderKey;

    this.root.className = "modal-backdrop";

    if (st.showMainMenu) {
      if (st.needsInitialAlias) {
        this.renderInitialAlias(st);
      } else if (st.menuScreen === "main") {
        this.renderMainMenu(st);
      } else if (st.menuScreen === "leaderboard") {
        this.renderLeaderboard(st, false);
      } else {
        this.renderSettings(st);
      }
      return;
    }

    if (st.gameOver) {
      if (st.showGameOverLeaderboard) {
        this.renderLeaderboard(st, true);
      } else {
        this.renderGameOver(st);
      }
    }
  }

  private renderAliasChipsHtml(recents: string[], excludeActive?: string): string {
    const list = recents.filter((a) => !excludeActive || a !== excludeActive).slice(0, 5);
    if (list.length === 0) return "";
    return `
      <div class="recent-wrap">
        <div class="muted-label">Jugadores recientes:</div>
        <div class="chip-row">
          ${list.map((a) => `<button type="button" class="chip-btn" data-chip-alias="${escapeHtml(a)}">${escapeHtml(a)}</button>`).join("")}
        </div>
      </div>
    `;
  }

  private bindAliasChips(root: HTMLElement): void {
    root.querySelectorAll<HTMLButtonElement>("[data-chip-alias]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const alias = btn.dataset.chipAlias || "";
        if (!alias) return;
        this.editingAlias = false;
        this.aliasError = "";
        this.lastRenderKey = "";
        this.cb.onAliasChange(alias);
      });
    });
  }

  private renderInlineAliasHtml(st: ModalRenderState, showReassign: boolean): string {
    if (!this.editingAlias) {
      const reassignHtml =
        showReassign && st.lastSavedRunId && st.lastSavedRunAlias && st.lastSavedRunAlias !== st.activeAlias
          ? `<div class="reassign-box">
               <span class="muted-label">Partida guardada como: <strong>${escapeHtml(st.lastSavedRunAlias)}</strong></span>
               <button type="button" class="btn btn-green btn-sm" id="btn-reassign">Reasignar a ${escapeHtml(st.activeAlias)}</button>
             </div>`
          : "";
      return `
        <div class="alias-row">
          <div><span class="muted-label">Jugador:</span> <span class="alias-name">${escapeHtml(st.activeAlias || "Jugador")}</span></div>
          <button type="button" class="btn btn-subtle btn-sm" id="btn-edit-alias">Cambiar alias</button>
        </div>
        ${reassignHtml}
      `;
    }
    return `
      <div class="alias-edit-box">
        <div class="gold-label">Cambiar alias del jugador:</div>
        <input id="input-alias-edit" class="sanctuary-input" maxlength="20" value="${escapeHtml(st.activeAlias)}" placeholder="Nuevo alias (1-20 caracteres)..." />
        ${this.aliasError ? `<div class="error-text">${escapeHtml(this.aliasError)}</div>` : ""}
        <div class="btn-row-2">
          <button type="button" class="btn btn-green btn-sm" id="btn-save-alias">Guardar</button>
          <button type="button" class="btn btn-subtle btn-sm" id="btn-cancel-alias">Cancelar</button>
        </div>
        ${this.renderAliasChipsHtml(st.recentAliases, st.activeAlias)}
      </div>
    `;
  }

  private bindInlineAlias(st: ModalRenderState): void {
    const editBtn = this.root.querySelector<HTMLButtonElement>("#btn-edit-alias");
    if (editBtn) {
      editBtn.addEventListener("click", () => {
        this.editingAlias = true;
        this.aliasError = "";
        this.lastRenderKey = "";
        this.render(st);
      });
    }
    const reassignBtn = this.root.querySelector<HTMLButtonElement>("#btn-reassign");
    if (reassignBtn) {
      reassignBtn.addEventListener("click", () => {
        this.cb.onReassignLastRun(st.activeAlias);
      });
    }
    const input = this.root.querySelector<HTMLInputElement>("#input-alias-edit");
    const saveBtn = this.root.querySelector<HTMLButtonElement>("#btn-save-alias");
    const cancelBtn = this.root.querySelector<HTMLButtonElement>("#btn-cancel-alias");
    const commit = () => {
      const clean = sanitizeAlias(input?.value || "");
      if (!clean) {
        this.aliasError = "Ingresa un alias válido (al menos 1 carácter).";
        this.lastRenderKey = "";
        this.render(st);
        return;
      }
      this.editingAlias = false;
      this.aliasError = "";
      this.lastRenderKey = "";
      this.cb.onAliasChange(clean);
    };
    if (input) {
      input.focus();
      input.select();
      input.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.key === "Enter") commit();
        if (e.key === "Escape") {
          this.editingAlias = false;
          this.aliasError = "";
          this.lastRenderKey = "";
          this.render(st);
        }
      });
    }
    saveBtn?.addEventListener("click", commit);
    cancelBtn?.addEventListener("click", () => {
      this.editingAlias = false;
      this.aliasError = "";
      this.lastRenderKey = "";
      this.render(st);
    });
    this.bindAliasChips(this.root);
  }

  private renderInitialAlias(st: ModalRenderState): void {
    this.root.innerHTML = `
      <div class="sanctuary-modal modal-md">
        <div class="modal-top-bar"></div>
        <h1 class="brand-title">SANDSHOT</h1>
        <div class="brand-sub">2.5D PIXEL-VOXEL ARENA · BLOOD WASM + WEBGL2</div>
        <div class="divider"></div>
        <div class="section-heading">INGRESA TU ALIAS</div>
        <p class="center-note">Se guardará para tus puntajes en el Top 10.<br/>Podrás cambiarlo luego si juega otra persona.</p>
        <input id="input-init-alias" class="sanctuary-input" maxlength="20" placeholder="Tu alias (1-20 caracteres)..." value="${escapeHtml(st.activeAlias)}" />
        ${this.aliasError ? `<div class="error-text">${escapeHtml(this.aliasError)}</div>` : ""}
        <button type="button" class="btn btn-primary btn-lg" id="btn-init-continue">CONTINUAR</button>
        ${this.renderAliasChipsHtml(st.recentAliases)}
      </div>
    `;
    const input = this.root.querySelector<HTMLInputElement>("#input-init-alias");
    const submit = () => {
      const clean = sanitizeAlias(input?.value || "");
      if (!clean) {
        this.aliasError = "Ingresa un alias para guardar tus puntajes.";
        this.lastRenderKey = "";
        this.render(st);
        return;
      }
      this.aliasError = "";
      this.lastRenderKey = "";
      this.cb.onAliasChange(clean);
    };
    if (input) {
      input.focus();
      input.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.key === "Enter") submit();
      });
    }
    this.root.querySelector("#btn-init-continue")?.addEventListener("click", submit);
    this.bindAliasChips(this.root);
  }

  private renderMainMenu(st: ModalRenderState): void {
    const d = st.settings.difficulty;
    const gm = st.settings.gameMode;
    this.root.innerHTML = `
      <div class="sanctuary-modal modal-md">
        <div class="modal-top-bar"></div>
        <h1 class="brand-title">SANDSHOT</h1>
        <div class="brand-sub">2.5D PIXEL-VOXEL ARENA · BLOOD WASM + WEBGL2</div>
        <div class="divider"></div>
        ${this.renderInlineAliasHtml(st, false)}
        <div class="divider"></div>
        <div class="muted-center">ESCENARIO</div>
        <div class="btn-row-2" style="margin-bottom:6px">
          <button type="button" class="btn diff-btn ${gm === GameMode.Classic ? "active-classic" : ""}" data-mode="0">CLÁSICO</button>
          <button type="button" class="btn diff-btn ${gm === GameMode.ElectroCoop ? "active-electro" : ""}" data-mode="1">CORTOCIRCUITO</button>
        </div>
        <div class="muted-center" style="margin-bottom:10px;font-size:11.5px;opacity:0.88">
          ${gm === GameMode.Classic
            ? "Santuario · Fuego Q · Jefe (5 ♥): Ignis Rex (Jabalina Solar, Pilares y Estocada)"
            : "Subestación · Agua Q · Jefe (5 ♥): Volt-Rex Mk.IX (Agujas Tesla, Descargas y Riel)"}
        </div>
        <div class="muted-center">DIFICULTAD</div>
        <div class="btn-row-4">
          <button type="button" class="btn diff-btn ${d === Difficulty.Easy ? "active-easy" : ""}" data-diff="0">FÁCIL</button>
          <button type="button" class="btn diff-btn ${d === Difficulty.Medium ? "active-med" : ""}" data-diff="1">MEDIO</button>
          <button type="button" class="btn diff-btn ${d === Difficulty.Hard ? "active-hard" : ""}" data-diff="2">DIFÍCIL</button>
          <button type="button" class="btn diff-btn ${d === Difficulty.Hardcore ? "active-hardcore" : ""}" data-diff="3">HARDCORE</button>
        </div>
        <div class="stack-gap">
          <button type="button" class="btn btn-primary btn-lg" id="btn-play">${st.hasStartedOnce ? "REANUDAR" : "JUGAR"}</button>
          ${st.hasStartedOnce ? `<button type="button" class="btn btn-subtle" id="btn-new-game">NUEVA PARTIDA</button>` : ""}
          <button type="button" class="btn btn-gold" id="btn-top10">RANKING TOP 10</button>
          <div class="btn-row-2">
            <button type="button" class="btn btn-subtle" id="btn-settings">CONTROLES Y AJUSTES</button>
            <button type="button" class="btn btn-subtle" id="btn-fullscreen">PANTALLA COMPLETA</button>
          </div>
        </div>
        <div class="footer-hint">WASD o Click der.: Mover · Q/E/F/R · 100 bajas = Corazón · 5 Corazones o 600 bajas = Jefe final · Remátalo con [F] y ganás</div>
      </div>
    `;
    this.bindInlineAlias(st);
    this.root.querySelectorAll<HTMLButtonElement>("[data-mode]").forEach((btn) => {
      btn.addEventListener("click", () => this.cb.onGameModeChange(Number(btn.dataset.mode) as GameMode));
    });
    this.root.querySelectorAll<HTMLButtonElement>("[data-diff]").forEach((btn) => {
      btn.addEventListener("click", () => this.cb.onDifficultyChange(Number(btn.dataset.diff) as Difficulty));
    });
    this.root.querySelector("#btn-play")?.addEventListener("click", () => this.cb.onStartOrResume());
    this.root.querySelector("#btn-new-game")?.addEventListener("click", () => this.cb.onNewGame());
    this.root.querySelector("#btn-top10")?.addEventListener("click", () => {
      this.editingAlias = false;
      this.cb.onLeaderboardFilterChange(st.leaderboardFilter);
      (this.root as unknown as { __nav?: (s: MenuScreen) => void }).__nav?.("leaderboard");
    });
    this.root.querySelector("#btn-settings")?.addEventListener("click", () => {
      this.editingAlias = false;
      (this.root as unknown as { __nav?: (s: MenuScreen) => void }).__nav?.("settings");
    });
    this.root.querySelector("#btn-fullscreen")?.addEventListener("click", () => this.cb.onToggleFullscreen());
  }

  private renderSettings(st: ModalRenderState): void {
    const s = st.settings;
    const rows: [string, RebindAction, string][] = [
      ["Habilidad Q (Bola de fuego)", "castQ", keyCodeLabel(s.keys.castQ)],
      ["Habilidad E (Desplazamiento)", "castE", keyCodeLabel(s.keys.castE)],
      ["Habilidad F (Flash / Castigo vs Jefe)", "castF", keyCodeLabel(s.keys.castF)],
      ["Habilidad R (Caos Ultimate)", "castR", keyCodeLabel(s.keys.castR)],
      ["Detener movimiento", "stopMove", keyCodeLabel(s.keys.stopMove)],
      ["Silenciar audio", "toggleMute", keyCodeLabel(s.keys.toggleMute)],
    ];

    this.root.innerHTML = `
      <div class="sanctuary-modal modal-lg">
        <div class="modal-top-bar"></div>
        <h2 class="modal-title">CONTROLES Y AJUSTES</h2>
        <div class="divider"></div>
        <div class="settings-section">
          <div class="section-sub">MOVIMIENTO: <strong>WASD</strong> o <strong>Click derecho</strong> · REINICIAR: <strong>ESPACIO</strong></div>
          <div class="rebind-list">
            ${rows
              .map(([label, act, key]) => {
                const listening = st.rebinding === act;
                return `<div class="rebind-row">
                  <span>${label}</span>
                  <button type="button" class="btn ${listening ? "btn-amber" : "btn-subtle"} btn-sm" data-rebind="${act}">
                    ${listening ? "Presiona tecla..." : escapeHtml(key)}
                  </button>
                </div>`;
              })
              .join("")}
          </div>
          <div class="settings-row">
            <span>Calidad visual WebGL2</span>
            <div class="btn-row-3 compact">
              <button type="button" class="btn btn-sm ${s.quality === 0 ? "btn-primary" : "btn-subtle"}" data-qual="0">Bajo 360p</button>
              <button type="button" class="btn btn-sm ${s.quality === 1 ? "btn-primary" : "btn-subtle"}" data-qual="1">Medio 540p</button>
              <button type="button" class="btn btn-sm ${s.quality === 2 ? "btn-primary" : "btn-subtle"}" data-qual="2">Alto 720p</button>
            </div>
          </div>
          <div class="settings-row">
            <span>Volumen General (${Math.round(s.volume * 100)}%)</span>
            <div class="vol-controls">
              <input id="range-vol" type="range" min="0" max="130" value="${Math.round(s.volume * 100)}" />
              <button type="button" class="btn btn-sm ${s.muted ? "btn-red" : "btn-subtle"}" id="btn-mute">
                ${s.muted ? "SILENCIADO" : "ACTIVO"}
              </button>
            </div>
          </div>
          <div class="settings-row">
            <span>Hitmarker Q (${Math.round(s.hitmarkerVolume * 100)}%)</span>
            <div class="vol-controls">
              <input id="range-hit" type="range" min="0" max="150" value="${Math.round(s.hitmarkerVolume * 100)}" />
            </div>
          </div>
          <div class="settings-row">
            <span>Ambiente (${Math.round(s.ambientVolume * 100)}%)</span>
            <div class="vol-controls">
              <input id="range-amb" type="range" min="0" max="100" value="${Math.round(s.ambientVolume * 100)}" />
              <button type="button" class="btn btn-sm ${s.ambientEnabled ? "btn-primary" : "btn-subtle"}" id="btn-amb">
                ${s.ambientEnabled ? "AMBIENTE ON" : "AMBIENTE OFF"}
              </button>
            </div>
          </div>
        </div>
        <div class="btn-row-2" style="margin-top:14px">
          <button type="button" class="btn btn-subtle" id="btn-reset-keys">Restaurar teclas</button>
          <button type="button" class="btn btn-primary" id="btn-back-menu">&lt; VOLVER AL MENÚ</button>
        </div>
      </div>
    `;

    this.root.querySelectorAll<HTMLButtonElement>("[data-rebind]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const act = btn.dataset.rebind as RebindAction;
        (this.root as unknown as { __rebind?: (a: RebindAction) => void }).__rebind?.(st.rebinding === act ? null : act);
      });
    });
    this.root.querySelectorAll<HTMLButtonElement>("[data-qual]").forEach((btn) => {
      btn.addEventListener("click", () => this.cb.onQualityChange(Number(btn.dataset.qual) as QualityPreset));
    });
    const vol = this.root.querySelector<HTMLInputElement>("#range-vol");
    vol?.addEventListener("input", () => {
      st.settings.volume = Number(vol.value) / 100;
      this.cb.onSettingsChange();
    });
    const hit = this.root.querySelector<HTMLInputElement>("#range-hit");
    hit?.addEventListener("input", () => {
      st.settings.hitmarkerVolume = Number(hit.value) / 100;
      this.cb.onSettingsChange();
    });
    const amb = this.root.querySelector<HTMLInputElement>("#range-amb");
    amb?.addEventListener("input", () => {
      st.settings.ambientVolume = Number(amb.value) / 100;
      this.cb.onSettingsChange();
    });
    this.root.querySelector("#btn-amb")?.addEventListener("click", () => {
      st.settings.ambientEnabled = !st.settings.ambientEnabled;
      this.cb.onUiClick?.();
      this.cb.onSettingsChange();
    });
    this.root.querySelector("#btn-mute")?.addEventListener("click", () => {
      st.settings.muted = !st.settings.muted;
      this.cb.onUiClick?.();
      this.cb.onSettingsChange();
    });
    this.root.querySelector("#btn-reset-keys")?.addEventListener("click", () => {
      st.settings.keys = defaultKeyBindings();
      this.cb.onSettingsChange();
    });
    this.root.querySelector("#btn-back-menu")?.addEventListener("click", () => {
      (this.root as unknown as { __nav?: (s: MenuScreen) => void }).__nav?.("main");
    });
  }

  private renderLeaderboard(st: ModalRenderState, fromGameOver: boolean): void {
    const lf = st.leaderboardFilter;
    const lmf = st.leaderboardModeFilter;
    const modeTag = st.sharedLeaderboard
      ? `<span class="badge-shared">RANKING COMPARTIDO EN VIVO</span>`
      : `<span class="badge-local">RANKING LOCAL (NAVEGADOR)</span>`;

    const rowsHtml =
      st.topScores.length === 0
        ? `<div class="empty-lb">Aún no hay puntajes registrados.<br/><span>¡Termina una partida para entrar al Top 10!</span></div>`
        : `<table class="lb-table">
            <thead>
              <tr><th>#</th><th>Alias</th><th>Puntaje</th><th>Bajas</th><th>Tiempo</th><th>Modo</th><th>Dif.</th></tr>
            </thead>
            <tbody>
              ${st.topScores
                .map((e, i) => {
                  const isLast = Boolean(st.lastSavedRunId && e.id === st.lastSavedRunId);
                  const isMe = e.alias === st.activeAlias;
                  const rankCls = i === 0 ? "rank-1" : i === 1 ? "rank-2" : i === 2 ? "rank-3" : "";
                  const mCls = e.gameMode === GameMode.ElectroCoop ? "teal-text" : "gold-text";
                  return `<tr class="${isLast ? "row-highlight" : ""}">
                    <td class="${rankCls}">#${i + 1}</td>
                    <td class="${isLast ? "gold-text" : isMe ? "teal-text" : ""}">${escapeHtml(e.alias)}</td>
                    <td class="score-cell">${e.score}</td>
                    <td>${e.kills ?? "-"}</td>
                    <td class="time-cell">${formatDuration(e.survivalTime)}</td>
                    <td class="${mCls}">${gameModeLabel(e.gameMode ?? GameMode.Classic)}</td>
                    <td class="${diffClass(e.difficulty)}">${difficultyLabel(e.difficulty)}</td>
                  </tr>`;
                })
                .join("")}
            </tbody>
          </table>`;

    this.root.innerHTML = `
      <div class="sanctuary-modal modal-xl">
        <div class="modal-top-bar"></div>
        <h2 class="modal-title">RANKING TOP 10</h2>
        <div class="lb-mode-row">${modeTag}</div>
        <div class="btn-row-3" style="margin-bottom:6px">
          <button type="button" class="btn btn-sm ${lmf === -1 ? "btn-primary" : "btn-subtle"}" data-lmf="-1">TODOS LOS MODOS</button>
          <button type="button" class="btn btn-sm ${lmf === 0 ? "active-classic" : "btn-subtle"}" data-lmf="0">CLÁSICO</button>
          <button type="button" class="btn btn-sm ${lmf === 1 ? "active-electro" : "btn-subtle"}" data-lmf="1">CORTOCIRCUITO</button>
        </div>
        <div class="btn-row-5">
          <button type="button" class="btn btn-sm ${lf === -1 ? "btn-primary" : "btn-subtle"}" data-lf="-1">TODAS</button>
          <button type="button" class="btn btn-sm ${lf === 0 ? "active-easy" : "btn-subtle"}" data-lf="0">FÁCIL</button>
          <button type="button" class="btn btn-sm ${lf === 1 ? "active-med" : "btn-subtle"}" data-lf="1">MEDIO</button>
          <button type="button" class="btn btn-sm ${lf === 2 ? "active-hard" : "btn-subtle"}" data-lf="2">DIFÍCIL</button>
          <button type="button" class="btn btn-sm ${lf === 3 ? "active-hardcore" : "btn-subtle"}" data-lf="3">HARDCORE</button>
        </div>
        <div class="divider"></div>
        ${rowsHtml}
        <div class="footer-note">Jugador actual: <strong>${escapeHtml(st.activeAlias || "Jugador")}</strong></div>
        <button type="button" class="btn btn-primary" id="btn-lb-back">
          ${fromGameOver ? "&lt; VOLVER AL RESUMEN" : "&lt; VOLVER AL MENÚ"}
        </button>
      </div>
    `;

    this.root.querySelectorAll<HTMLButtonElement>("[data-lmf]").forEach((btn) => {
      btn.addEventListener("click", () => this.cb.onLeaderboardModeFilterChange(Number(btn.dataset.lmf)));
    });
    this.root.querySelectorAll<HTMLButtonElement>("[data-lf]").forEach((btn) => {
      btn.addEventListener("click", () => this.cb.onLeaderboardFilterChange(Number(btn.dataset.lf)));
    });
    this.root.querySelector("#btn-lb-back")?.addEventListener("click", () => {
      if (fromGameOver) {
        (this.root as unknown as { __goLb?: (v: boolean) => void }).__goLb?.(false);
      } else {
        (this.root as unknown as { __nav?: (s: MenuScreen) => void }).__nav?.("main");
      }
    });
  }

  private renderGameOver(st: ModalRenderState): void {
    const b = st.breakdown;
    if (!b) return;
    const isActiveMove = b.activeMoveRatio >= 0.45;
    const mobSub = isActiveMove ? "Kiting activo" : b.activeMoveRatio >= 0.2 ? "Movimiento moderado" : "Poca movilidad";
    const mobPct = Math.round(b.activeMoveRatio * 100);
    const rankBadge = st.lastSavedRunIsRecord
      ? `<div class="go-badge record">★ NUEVO RÉCORD PERSONAL ★</div>`
      : st.lastSavedRunRank > 0 && st.lastSavedRunRank <= 10
        ? `<div class="go-badge top10">TOP #${st.lastSavedRunRank} DEL RANKING</div>`
        : "";

    this.root.innerHTML = `
      <div class="sanctuary-modal modal-xl gameover-modal">
        <div class="modal-top-bar"></div>
        <h2 class="go-title ${st.victory ? "victory" : ""}">${st.victory ? "¡VICTORIA! · JEFE DERROTADO" : "PARTIDA TERMINADA"}</h2>
        <div class="go-meta">
          <span class="gold-text">${escapeHtml(st.activeAlias || "Jugador")}</span> ·
          <span class="${st.gameMode === GameMode.ElectroCoop ? "teal-text" : "gold-text"}">${gameModeLabel(st.gameMode)}</span> ·
          ${formatDuration(st.survivalTime)} ·
          <span class="${diffClass(st.difficulty)}">${difficultyLabel(st.difficulty)}</span>
        </div>

        <div class="go-hero-score">
          <div class="muted-label">PUNTAJE FINAL PRORRATEADO</div>
          <div class="hero-digits">${b.finalScore}</div>
          ${rankBadge}
        </div>

        <div class="stat-grid">
          <div class="stat-card accent-red">
            <div class="stat-label">OBJETIVOS ELIMINADOS</div>
            <div class="stat-value">${b.kills}</div>
            <div class="stat-sub">Base combate: ${b.combatScore} pts</div>
          </div>
          <div class="stat-card accent-gold">
            <div class="stat-label">MEJOR RACHA Q</div>
            <div class="stat-value">${b.bestStreak} ${b.bestStreak >= 25 ? `<span class="x2-tag">x2</span>` : ""}</div>
            <div class="stat-sub teal-text">+${b.streakBonus} bono de precisión</div>
          </div>
          <div class="stat-card accent-teal">
            <div class="stat-label">DISTANCIA RECORRIDA</div>
            <div class="stat-value">${b.distanceKm.toFixed(2)} km</div>
            <div class="stat-sub">${mobSub} (${mobPct}%)</div>
          </div>
          <div class="stat-card ${isActiveMove ? "accent-green" : "accent-amber"}">
            <div class="stat-label">FACTOR MOVILIDAD</div>
            <div class="stat-value ${isActiveMove ? "green-text" : "amber-text"}">×${b.mobilityMultiplier.toFixed(2)}</div>
            <div class="stat-sub">Prorrateo por kiting</div>
          </div>
        </div>

        <div class="formula-ribbon">
          (${b.combatScore} <span class="muted">combate</span> + ${b.streakBonus} <span class="muted">racha</span>) ×
          <strong class="${isActiveMove ? "green-text" : "amber-text"}">${b.mobilityMultiplier.toFixed(2)}</strong>
          <span class="muted">movilidad</span> = <strong class="gold-text">${b.finalScore}</strong>
        </div>

        <div class="divider"></div>
        ${this.renderInlineAliasHtml(st, true)}

        <div class="btn-row-2" style="margin-top:12px">
          <button type="button" class="btn btn-primary btn-lg" id="btn-play-again">JUGAR DE NUEVO [ESPACIO]</button>
          <button type="button" class="btn btn-gold btn-lg" id="btn-go-top10">RANKING TOP 10</button>
        </div>
        <button type="button" class="btn btn-subtle" id="btn-go-menu" style="margin-top:8px">MENÚ PRINCIPAL</button>
      </div>
    `;

    this.bindInlineAlias(st);
    this.root.querySelector("#btn-play-again")?.addEventListener("click", () => this.cb.onNewGame());
    this.root.querySelector("#btn-go-top10")?.addEventListener("click", () => {
      this.cb.onLeaderboardFilterChange(st.leaderboardFilter);
      (this.root as unknown as { __goLb?: (v: boolean) => void }).__goLb?.(true);
    });
    this.root.querySelector("#btn-go-menu")?.addEventListener("click", () => {
      (this.root as unknown as { __openMenu?: () => void }).__openMenu?.();
    });
  }
}

export function attachModalNavigation(
  root: HTMLElement,
  handlers: {
    onNav: (s: MenuScreen) => void;
    onRebind: (a: RebindAction) => void;
    onGoLb: (v: boolean) => void;
    onOpenMenu: () => void;
  }
): void {
  const el = root as unknown as {
    __nav?: (s: MenuScreen) => void;
    __rebind?: (a: RebindAction) => void;
    __goLb?: (v: boolean) => void;
    __openMenu?: () => void;
  };
  el.__nav = handlers.onNav;
  el.__rebind = handlers.onRebind;
  el.__goLb = handlers.onGoLb;
  el.__openMenu = handlers.onOpenMenu;
}

export type { ScoreStore };
