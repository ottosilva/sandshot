import "./style.css";
import { SoundEngine } from "./audio/soundEngine";
import { ScoreEntry, ScoreStore } from "./core/scoreStore";
import { QualityPreset, loadSettings, saveSettings } from "./core/settings";
import { ArenaWorld } from "./game/world";
import { initBloodWasm } from "./game/wasmBridge";
import { AudioCueFlag, AudioCueKind, Difficulty, GameMode, InputState, PickupKind, Vec2, VisualEvent } from "./game/types";
import { WebGLEngine } from "./render/webglEngine";
import { HudCanvas } from "./ui/hudCanvas";
import { MenuScreen, ModalManager, RebindAction, attachModalNavigation } from "./ui/modals";

const glCanvas = document.getElementById("gl-canvas") as HTMLCanvasElement;
const hudCanvasEl = document.getElementById("hud-canvas") as HTMLCanvasElement;
const menuBtn = document.getElementById("menu-btn") as HTMLButtonElement;
const modalRoot = document.getElementById("modal-root") as HTMLElement;
const bootLoader = document.getElementById("boot-loader") as HTMLElement | null;
const bootBar = document.getElementById("boot-bar") as HTMLElement | null;
const bootStatus = document.getElementById("boot-status") as HTMLElement | null;

function setBootProgress(pct: number, label: string): void {
  if (bootBar) bootBar.style.width = `${Math.max(4, Math.min(100, Math.round(pct)))}%`;
  if (bootStatus) bootStatus.textContent = label;
}

function hideBootLoader(): void {
  if (!bootLoader) return;
  bootLoader.classList.add("hidden");
  window.setTimeout(() => bootLoader.remove(), 260);
}

function showFatalError(msg: string): void {
  document.body.innerHTML = `
    <div class="fatal-error">
      <div class="fatal-box">
        <h2 style="color:#ff7b72;margin-top:0">No se pudo iniciar Sandshot</h2>
        <p>${msg}</p>
        <button type="button" onclick="location.reload()" style="margin-top:12px;padding:8px 18px;border-radius:6px;border:1px solid #e8c258;background:#162a42;color:#f8f6ee;font-weight:700;cursor:pointer">Reintentar</button>
      </div>
    </div>
  `;
}

async function bootstrap(): Promise<void> {
  const settings = loadSettings();
  const hasSavedSettings = !!localStorage.getItem("sandshot_web_settings_v1");
  const scoreStore = new ScoreStore();
  const sound = new SoundEngine();
  sound.setVolume(settings.volume);
  sound.setHitmarkerVolume(settings.hitmarkerVolume);
  sound.setAmbientVolume(settings.ambientVolume);
  sound.setAmbientEnabled(settings.ambientEnabled);
  sound.setAmbientMode(settings.gameMode);
  sound.setMuted(settings.muted);

  glCanvas.addEventListener("webglcontextlost", (ev) => {
    ev.preventDefault();
    showFatalError("El navegador reinició el contexto gráfico WebGL2. Pulsa Reintentar o recarga la pestaña.");
  });

  let engine: WebGLEngine;
  try {
    setBootProgress(12, "Cargando núcleo Blood WASM...");
    await initBloodWasm();
    engine = await WebGLEngine.create(glCanvas, settings.quality, (pct, msg) => setBootProgress(pct, msg));
    if (engine.isSoftwareRenderer && !hasSavedSettings && settings.quality > 0) {
      settings.quality = 0;
      engine.setQualityPreset(0);
    }
  } catch (err) {
    showFatalError(err instanceof Error ? err.message : String(err));
    return;
  }
  hideBootLoader();

  const hud = new HudCanvas(hudCanvasEl);
  const world = new ArenaWorld(settings.difficulty, 0, settings.gameMode);
  engine.resetTerrain(settings.gameMode);

  let activeAlias = scoreStore.loadLastAlias();
  let showMainMenu = true;
  let needsInitialAlias = activeAlias.length === 0;
  let hasStartedOnce = false;
  let menuScreen: MenuScreen = "main";
  let showGameOverLeaderboard = false;
  let rebinding: RebindAction = null;

  let leaderboardFilter = -1;
  let leaderboardModeFilter = -1;
  let topScores: ScoreEntry[] = [];
  let lastSavedRunId = "";
  let lastSavedRunAlias = "";
  let lastSavedRunRank = 0;
  let lastSavedRunIsRecord = false;
  let runScoreRecorded = false;
  let wasRunning = true;

  const refreshLeaderboard = async () => {
    topScores = await scoreStore.topScores(leaderboardFilter, 10, leaderboardModeFilter);
    const best = await scoreStore.bestScore(-1, world.gameMode);
    world.setBestScore(best);
    modals.invalidate();
  };

  const resetRunState = () => {
    world.reset();
    engine.resetTerrain(world.gameMode);
    hud.resetRun();
    runScoreRecorded = false;
    lastSavedRunId = "";
    lastSavedRunAlias = "";
    lastSavedRunRank = 0;
    lastSavedRunIsRecord = false;
    showGameOverLeaderboard = false;
    wasRunning = true;
    modals.resetAliasEdit();
  };

  const modals = new ModalManager(modalRoot, {
    onStartOrResume: () => {
      sound.unlock();
      showMainMenu = false;
      hasStartedOnce = true;
      rebinding = null;
      modals.resetAliasEdit();
    },
    onNewGame: () => {
      sound.unlock();
      resetRunState();
      showMainMenu = false;
      hasStartedOnce = true;
      rebinding = null;
    },
    onDifficultyChange: (d: Difficulty) => {
      if (settings.difficulty !== d) {
        settings.difficulty = d;
        saveSettings(settings);
        world.setDifficulty(d, true);
        resetRunState();
      }
    },
    onGameModeChange: (m: GameMode) => {
      if (settings.gameMode !== m) {
        settings.gameMode = m;
        saveSettings(settings);
        world.setGameMode(m, true);
        resetRunState();
        void refreshLeaderboard();
      }
    },
    onSettingsChange: () => {
      saveSettings(settings);
      sound.setVolume(settings.volume);
      sound.setHitmarkerVolume(settings.hitmarkerVolume);
      sound.setAmbientVolume(settings.ambientVolume);
      sound.setAmbientEnabled(settings.ambientEnabled);
      sound.setMuted(settings.muted);
      modals.invalidate();
    },
    onUiClick: () => {
      sound.unlock();
      sound.play(AudioCueKind.UiClick, 0, 0.72);
    },
    onQualityChange: (q: QualityPreset) => {
      settings.quality = q;
      saveSettings(settings);
      engine.setQualityPreset(q);
      modals.invalidate();
    },
    onAliasChange: (alias: string) => {
      activeAlias = scoreStore.saveLastAlias(alias);
      needsInitialAlias = false;
      modals.invalidate();
    },
    onReassignLastRun: async (alias: string) => {
      if (!lastSavedRunId) return;
      const ok = await scoreStore.updateRunAlias(lastSavedRunId, alias);
      if (ok) {
        lastSavedRunAlias = alias;
        await refreshLeaderboard();
      }
    },
    onToggleFullscreen: () => {
      if (!document.fullscreenElement) {
        void document.documentElement.requestFullscreen?.();
      } else {
        void document.exitFullscreen?.();
      }
    },
    onLeaderboardFilterChange: async (f: number) => {
      leaderboardFilter = f;
      await refreshLeaderboard();
    },
    onLeaderboardModeFilterChange: async (mf: number) => {
      leaderboardModeFilter = mf;
      await refreshLeaderboard();
    },
  });

  attachModalNavigation(modalRoot, {
    onNav: (s) => {
      menuScreen = s;
      rebinding = null;
      modals.invalidate();
    },
    onRebind: (a) => {
      rebinding = a;
      modals.invalidate();
    },
    onGoLb: (v) => {
      showGameOverLeaderboard = v;
      modals.invalidate();
    },
    onOpenMenu: () => {
      showMainMenu = true;
      menuScreen = "main";
      showGameOverLeaderboard = false;
      modals.resetAliasEdit();
    },
  });

  menuBtn.addEventListener("click", () => {
    showMainMenu = true;
    menuScreen = "main";
    showGameOverLeaderboard = false;
    modals.resetAliasEdit();
  });

  await refreshLeaderboard();

  // Optional deterministic demo scenes (?demo=calm|x2|gameover|evap) for visual inspection
  const demoMode = new URLSearchParams(window.location.search).get("demo");
  if (demoMode) {
    activeAlias = "Otto";
    needsInitialAlias = false;
    showMainMenu = false;
    hasStartedOnce = true;
    world.setAutoSpawn(false);
    world.reset(1337);
    const noopIn = (): InputState => ({
      cursorWorld: { x: 640, y: 260 },
      moveAxis: { x: 0, y: 0 },
      rightClickHeld: false,
      rightClickPressed: false,
      castQ: false,
      castE: false,
      castF: false,
      castR: false,
      stopMove: false,
      restart: false,
    });
    if (demoMode === "calm") {
      world.spawnNpcAt({ x: 355, y: 170 });
      world.spawnNpcAt({ x: 615, y: 195 });
      world.spawnNpcAt({ x: 590, y: 345 });
      world.spawnNpcAt({ x: 340, y: 365 });
      for (let i = 0; i < 40; ++i) world.step(1 / 120, noopIn());
    } else if (demoMode === "x2") {
      for (let k = 0; k < 26; ++k) {
        world.spawnNpcAt({ x: 540, y: 270 });
        world.tryCastQ({ x: 540, y: 270 });
        for (let s = 0; s < 65; ++s) {
          const inp = noopIn();
          inp.moveAxis = { x: k % 2 === 0 ? 0.4 : -0.4, y: 0.2 };
          world.step(1 / 120, inp);
        }
      }
      world.spawnNpcAt({ x: 330, y: 185 });
      world.spawnNpcAt({ x: 640, y: 205 });
      world.spawnNpcAt({ x: 595, y: 355 });
      world.tryCastF({ x: 530, y: 255 });
      for (const n of world.consumeHudNotices()) hud.pushNotice(n);
    } else if (demoMode === "evap") {
      world.spawnNpcAt({ x: 595, y: 175 });
      world.spawnNpcAt({ x: 650, y: 270 });
      world.tryCastE({ x: 555, y: 190 });
      world.tryCastR();
      const evs = world.consumeEvents();
      engine.renderFrame(world, evs, { x: 620, y: 220 }, 1 / 60, false);
      for (let f = 0; f < 14; ++f) {
        world.step(1 / 60, noopIn());
        engine.renderFrame(world, world.consumeEvents(), { x: 620, y: 220 }, 1 / 60, false);
      }
    } else if (demoMode === "blast") {
      // Show all 3 stages simultaneously: hit-recoil burn (right), climax detonation (upper-left), post-ash (lower-left)!
      world.spawnNpcAt({ x: 350, y: 270 });
      world.tryCastQ({ x: 350, y: 270 });
      for (let f = 0; f < 17; ++f) {
        world.step(1 / 60, noopIn());
        engine.renderFrame(world, world.consumeEvents(), { x: 350, y: 270 }, 1 / 60, false);
        for (const n of world.consumeHudNotices()) hud.pushNotice(n);
      }
      world.player.qCooldownLeft = 0;
      world.spawnNpcAt({ x: 565, y: 255 });
      world.tryCastQ({ x: 565, y: 255 });
      for (let f = 0; f < 9; ++f) {
        world.step(1 / 60, noopIn());
        engine.renderFrame(world, world.consumeEvents(), { x: 615, y: 255 }, 1 / 60, false);
        for (const n of world.consumeHudNotices()) hud.pushNotice(n);
      }
    } else if (demoMode === "orbs") {
      world.spawnPickupAt(PickupKind.GoldJackpot, { x: 380, y: 240 });
      world.spawnPickupAt(PickupKind.BounceQ, { x: 560, y: 225 });
      world.spawnPickupAt(PickupKind.SlowMinions, { x: 400, y: 345 });
      world.spawnPickupAt(PickupKind.ResetCooldowns, { x: 585, y: 340 });
      world.spawnNpcAt({ x: 310, y: 190 });
      world.spawnNpcAt({ x: 650, y: 270 });
      for (let i = 0; i < 30; ++i) world.step(1 / 120, noopIn());
    } else if (demoMode === "electro") {
      world.setGameMode(GameMode.ElectroCoop, true);
      engine.resetTerrain(GameMode.ElectroCoop);
      world.spawnPickupAt(PickupKind.GoldJackpot, { x: 375, y: 235 });
      world.spawnPickupAt(PickupKind.ResetCooldowns, { x: 590, y: 335 });
      world.spawnNpcAt({ x: 350, y: 270 });
      world.spawnNpcAt({ x: 610, y: 225 });
      world.tryCastQ({ x: 350, y: 270 });
      for (let f = 0; f < 16; ++f) {
        world.step(1 / 60, noopIn());
        engine.renderFrame(world, world.consumeEvents(), { x: 610, y: 225 }, 1 / 60, false);
        for (const n of world.consumeHudNotices()) hud.pushNotice(n);
      }
    } else if (demoMode === "boss_classic" || demoMode === "boss_electro") {
      const m = demoMode === "boss_electro" ? GameMode.ElectroCoop : GameMode.Classic;
      world.setGameMode(m, true);
      engine.resetTerrain(m);
      world.spawnBossNow();
      world.setBossHpForTesting(900);
      for (let f = 0; f < 95; ++f) {
        world.step(1 / 60, noopIn());
        engine.renderFrame(world, world.consumeEvents(), { x: 640, y: 260 }, 1 / 60, false);
        for (const n of world.consumeHudNotices()) hud.pushNotice(n);
      }
    } else if (demoMode === "victory") {
      world.setGodMode(true);
      world.spawnBossNow();
      world.setBossHpForTesting(300);
      world.player.pos = { x: world.boss.pos.x - 150, y: world.boss.pos.y };
      world.tryCastF(world.boss.pos);
      for (let s = 0; s < 240 && !world.isRunOver; ++s) world.step(1 / 120, noopIn());
      runScoreRecorded = true;
    } else if (demoMode === "gameover") {
      for (let k = 0; k < 28; ++k) {
        world.spawnNpcAt({ x: 540, y: 270 });
        world.tryCastQ({ x: 540, y: 270 });
        for (let s = 0; s < 65; ++s) {
          const inp = noopIn();
          inp.moveAxis = { x: k % 2 === 0 ? 0.8 : -0.8, y: 0.35 };
          world.step(1 / 120, inp);
        }
      }
      world.spawnNpcAt({ x: world.player.pos.x + 8, y: world.player.pos.y });
      for (let s = 0; s < 40 && !world.isRunOver; ++s) world.step(1 / 120, noopIn());
      runScoreRecorded = true;
      lastSavedRunRank = 1;
      lastSavedRunIsRecord = true;
    }
  }

  // Input state
  const heldKeys = new Set<string>();
  let cursorClient: Vec2 = { x: window.innerWidth * 0.5, y: window.innerHeight * 0.5 };
  let rightClickHeld = false;
  let rightClickPressed = false;
  let castQ = false;
  let castE = false;
  let castF = false;
  let castR = false;
  let stopMove = false;
  let restartQueued = false;

  const isTypingInInput = (): boolean => {
    const el = document.activeElement;
    return Boolean(el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA"));
  };

  window.addEventListener("resize", () => {
    engine.updateLayout();
    hud.resize();
  });

  window.addEventListener("contextmenu", (e) => {
    e.preventDefault();
  });

  window.addEventListener("pointermove", (e) => {
    cursorClient = { x: e.clientX, y: e.clientY };
  });

  window.addEventListener("pointerdown", (e) => {
    sound.unlock();
    cursorClient = { x: e.clientX, y: e.clientY };
    if (showMainMenu || world.isRunOver) return;
    if (e.button === 2) {
      rightClickHeld = true;
      rightClickPressed = true;
    }
  });

  window.addEventListener("pointerup", (e) => {
    if (e.button === 2) rightClickHeld = false;
  });

  window.addEventListener("blur", () => {
    heldKeys.clear();
    rightClickHeld = false;
  });

  window.addEventListener("keydown", (e) => {
    sound.unlock();
    if (rebinding) {
      e.preventDefault();
      if (e.code === "Escape") {
        rebinding = null;
      } else {
        settings.keys[rebinding] = e.code;
        saveSettings(settings);
        rebinding = null;
      }
      modals.invalidate();
      return;
    }

    if (isTypingInInput()) return;

    if (e.code === "Escape") {
      e.preventDefault();
      if (showMainMenu && !needsInitialAlias) {
        if (menuScreen !== "main") {
          menuScreen = "main";
        } else if (hasStartedOnce) {
          showMainMenu = false;
        }
      } else if (!showMainMenu) {
        showMainMenu = true;
        menuScreen = "main";
        showGameOverLeaderboard = false;
      }
      modals.resetAliasEdit();
      return;
    }

    if (e.code === settings.keys.toggleMute && !e.repeat) {
      settings.muted = !settings.muted;
      saveSettings(settings);
      sound.setMuted(settings.muted);
      modals.invalidate();
      return;
    }

    if (showMainMenu) return;

    if (world.isRunOver && e.code === "Space" && !e.repeat) {
      e.preventDefault();
      resetRunState();
      return;
    }

    heldKeys.add(e.code);

    if (!e.repeat) {
      if (e.code === settings.keys.castQ) castQ = true;
      else if (e.code === settings.keys.castE) castE = true;
      else if (e.code === settings.keys.castF) castF = true;
      else if (e.code === settings.keys.castR) castR = true;
      else if (e.code === settings.keys.stopMove) stopMove = true;
    }
  });

  window.addEventListener("keyup", (e) => {
    heldKeys.delete(e.code);
  });

  // 120 Hz fixed-timestep game loop + WebGL2 + Frameless HUD
  const FIXED_DT = 1 / 120;
  let accum = 0;
  let lastTs = performance.now();

  const frame = (ts: number) => {
    const rawDt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
    lastTs = ts;

    const paused = showMainMenu;
    const cursorWorld = engine.screenToArena(cursorClient.x, cursorClient.y);
    const frameEvents: VisualEvent[] = [];

    if (!paused && !demoMode) {
      accum += rawDt;
      let steps = 0;
      while (accum >= FIXED_DT && steps < 6) {
        const moveX = (heldKeys.has("KeyD") || heldKeys.has("ArrowRight") ? 1 : 0) - (heldKeys.has("KeyA") || heldKeys.has("ArrowLeft") ? 1 : 0);
        const moveY = (heldKeys.has("KeyS") || heldKeys.has("ArrowDown") ? 1 : 0) - (heldKeys.has("KeyW") || heldKeys.has("ArrowUp") ? 1 : 0);

        const inp: InputState = {
          cursorWorld,
          moveAxis: { x: moveX, y: moveY },
          rightClickHeld,
          rightClickPressed,
          castQ,
          castE,
          castF,
          castR,
          stopMove,
          restart: restartQueued,
        };
        rightClickPressed = false;
        castQ = false;
        castE = false;
        castF = false;
        castR = false;
        stopMove = false;
        restartQueued = false;

        world.step(FIXED_DT, inp);
        for (const ev of world.consumeEvents()) frameEvents.push(ev);
        for (const cue of world.consumeAudioCues()) {
          const pan = (cue.pos.x / world.config.width) * 2 - 1;
          sound.playCue(cue, pan);
        }
        for (const notice of world.consumeHudNotices()) {
          hud.pushNotice(notice);
        }

        accum -= FIXED_DT;
        ++steps;
      }
    } else if (demoMode) {
      // Gently tick render clock & ambient waterfall/fireflies in demo screenshots
      for (const ev of world.consumeEvents()) frameEvents.push(ev);
    }

    // Record prorated final score automatically when a live run ends
    if (wasRunning && world.isRunOver && !runScoreRecorded) {
      runScoreRecorded = true;
      const bd = world.computeFinalScore();
      const prevBest = world.bestScore;
      // Balatro-style ascending score tally ticks when finalizing run score
      if (bd.finalScore > 0) {
        for (let t = 0; t < 8; ++t) {
          window.setTimeout(() => {
            sound.play(AudioCueKind.ScoreTallyTick, 0, 0.58, 1.0, t, 0);
          }, t * 55);
        }
      }
      void scoreStore
        .recordRun({
          alias: activeAlias || "Jugador",
          score: bd.finalScore,
          survivalTime: world.survivalTime,
          difficulty: world.difficulty,
          gameMode: world.gameMode,
          kills: bd.kills,
          bestStreak: bd.bestStreak,
          distanceKm: bd.distanceKm,
        })
        .then(async ({ entry, rank }) => {
          lastSavedRunId = entry.id;
          lastSavedRunAlias = entry.alias;
          lastSavedRunRank = rank;
          lastSavedRunIsRecord = bd.finalScore > 0 && bd.finalScore > prevBest;
          if (lastSavedRunIsRecord) {
            window.setTimeout(() => {
              sound.play(AudioCueKind.NewRecordFanfare, 0, 0.92, 1.0, 0, AudioCueFlag.StereoWide);
            }, 460);
          }
          await refreshLeaderboard();
        });
    }
    wasRunning = !world.isRunOver;

    // Keep procedural ambient bed synchronized with active gameplay & mode
    sound.setAmbientMode(world.gameMode);
    sound.setAmbientActive(!showMainMenu && !world.isRunOver);

    // Render WebGL2 HD-2D scene
    engine.renderFrame(world, frameEvents, cursorWorld, rawDt, paused);

    // Render Frameless Canvas2D HUD
    const showHud = !showMainMenu || hasStartedOnce;
    hud.render(world, engine, settings, activeAlias, showHud, showMainMenu, rawDt);

    // Position frameless top-left Menu button inside the active 16:9 viewport
    const vr = engine.viewportRect;
    menuBtn.hidden = showMainMenu;
    menuBtn.style.left = `${vr.x + 14}px`;
    menuBtn.style.top = `${vr.y + 10}px`;

    // Render Modals when Menu or Game Over is active
    modals.render({
      showMainMenu,
      needsInitialAlias,
      hasStartedOnce,
      menuScreen,
      gameOver: world.isRunOver,
      victory: world.isVictory,
      showGameOverLeaderboard,
      activeAlias,
      recentAliases: scoreStore.recentAliases(),
      lastSavedRunId,
      lastSavedRunAlias,
      lastSavedRunRank,
      lastSavedRunIsRecord,
      leaderboardFilter,
      leaderboardModeFilter,
      topScores,
      sharedLeaderboard: scoreStore.sharedMode,
      settings,
      rebinding,
      survivalTime: world.survivalTime,
      difficulty: world.difficulty,
      gameMode: world.gameMode,
      bestScore: world.bestScore,
      breakdown: world.isRunOver ? world.computeFinalScore() : null,
    });

    requestAnimationFrame(frame);
  };

  requestAnimationFrame(frame);
}

void bootstrap();
