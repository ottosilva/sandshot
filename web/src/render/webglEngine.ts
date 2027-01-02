import { QualityPreset } from "../core/settings";
import { ArenaWorld } from "../game/world";
import {
  BossAttackState,
  BossKind,
  GameMode,
  NpcArchetype,
  PickupGroup,
  PickupKind,
  Vec2,
  VisualEvent,
  VisualEventKind,
  findPickupMeta,
} from "../game/types";
import {
  BLOOM_H_FS,
  ENTITY_FS,
  ENTITY_VS,
  FLUID_DYE_FS,
  FLUID_VEL_FS,
  LIGHTMAP_BAKE_FS,
  PARTICLE_FS,
  PARTICLE_VS,
  QUAD_VS,
  SAND_CA_FS,
  SPRITE_BAKE_BOSS_CLASSIC_FS,
  SPRITE_BAKE_BOSS_ELECTRO_FS,
  SPRITE_BAKE_CHICKEN_FS,
  SPRITE_BAKE_HEART_FS,
  SPRITE_BAKE_HERO_FS,
  SPRITE_BAKE_LANCER_FS,
  SPRITE_OUTLINE_FS,
  TERRAIN_COMPOSITE_FS,
  TERRAIN_INIT_FS,
  TONEMAP_FS,
  VFX_QUAD_FS,
  VFX_QUAD_VS,
} from "./shaders";

// Exact 2.5D camera constants matching shaders/common/types.glsl & src/vk/vulkan_engine.cpp
const kArenaW = 960;
const kArenaH = 540;
const kCamD0 = 1.24;
const kCamD1 = 0.78;
const kCamTopY = 0.11;
const kCamBotY = 0.94;
const kCamScaleX = 1.0;
const kCamLiftZ = 0.92;

const kSandW = 640;
const kSandH = 360;
const kFluidW = 240;
const kFluidH = 135;
const kAtlasW = 1024;
const kAtlasH = 512;
const kChickenAtlasH = 256;
const kBossAtlasH = 256;
const kMaxBossHazards = 12;

const kMaxEmitters = 16;
const kMaxLights = 12;
const kMaxShadowChars = 48;
const kMaxParticles = 4200;

const kBrazierPos: readonly Vec2[] = [
  { x: 38, y: 162 },
  { x: 362, y: 26 },
  { x: 922, y: 162 },
  { x: 836, y: 496 },
  { x: 126, y: 496 },
  { x: 586, y: 504 },
];

export interface ViewportRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface RenderTarget {
  tex: WebGLTexture;
  fbo: WebGLFramebuffer;
  depthRb?: WebGLRenderbuffer;
  width: number;
  height: number;
}

interface Particle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
  drag: number;
  life: number;
  maxLife: number;
  r: number;
  g: number;
  b: number;
  size: number;
  windAffected: boolean;
}

interface DrawableEntity {
  x: number;
  y: number;
  fx: number;
  fy: number;
  radius: number;
  animPhase: number;
  kind: number; // 0=hero, 1=npc, 5=heart, 6=brazier/tesla, 8=floating pickup orb
  flags: number;
  tie: number;
}

interface PendingProgram {
  label: string;
  vs: WebGLShader;
  fs: WebGLShader;
  prog: WebGLProgram;
}

interface ParallelCompileExt {
  COMPLETION_STATUS_KHR: number;
}

function yieldTick(ms = 0): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function beginLinkProgram(
  gl: WebGL2RenderingContext,
  vsSrc: string,
  fsSrc: string,
  label: string
): PendingProgram {
  const vs = gl.createShader(gl.VERTEX_SHADER);
  const fs = gl.createShader(gl.FRAGMENT_SHADER);
  const prog = gl.createProgram();
  if (!vs || !fs || !prog) throw new Error(`Failed to allocate WebGL shader/program: ${label}`);
  gl.shaderSource(vs, vsSrc);
  gl.compileShader(vs);
  gl.shaderSource(fs, fsSrc);
  gl.compileShader(fs);
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  return { label, vs, fs, prog };
}

function finishLinkProgram(gl: WebGL2RenderingContext, p: PendingProgram): WebGLProgram {
  const linked = gl.getProgramParameter(p.prog, gl.LINK_STATUS);
  if (!linked) {
    const vsOk = gl.getShaderParameter(p.vs, gl.COMPILE_STATUS);
    const fsOk = gl.getShaderParameter(p.fs, gl.COMPILE_STATUS);
    const vsLog = vsOk ? "" : `VS:\n${gl.getShaderInfoLog(p.vs) || "unknown"}\n`;
    const fsLog = fsOk ? "" : `FS:\n${gl.getShaderInfoLog(p.fs) || "unknown"}\n`;
    const pLog = gl.getProgramInfoLog(p.prog) || "";
    gl.deleteShader(p.vs);
    gl.deleteShader(p.fs);
    gl.deleteProgram(p.prog);
    throw new Error(`WebGL2 shader compile/link failed (${p.label}):\n${vsLog}${fsLog}${pLog}`);
  }
  gl.deleteShader(p.vs);
  gl.deleteShader(p.fs);
  return p.prog;
}

function createTexture(
  gl: WebGL2RenderingContext,
  width: number,
  height: number,
  internalFormat: number,
  format: number,
  type: number,
  filter: number
): WebGLTexture {
  const tex = gl.createTexture();
  if (!tex) throw new Error("Failed to create WebGL texture");
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, width, height, 0, format, type, null);
  gl.bindTexture(gl.TEXTURE_2D, null);
  return tex;
}

function createRT(
  gl: WebGL2RenderingContext,
  width: number,
  height: number,
  internalFormat: number,
  format: number,
  type: number,
  filter: number,
  withDepth = false
): RenderTarget {
  const tex = createTexture(gl, width, height, internalFormat, format, type, filter);
  const fbo = gl.createFramebuffer();
  if (!fbo) throw new Error("Failed to create framebuffer");
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  let depthRb: WebGLRenderbuffer | undefined;
  if (withDepth) {
    const rb = gl.createRenderbuffer();
    if (!rb) throw new Error("Failed to create depth renderbuffer");
    gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, width, height);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);
    depthRb = rb;
  }
  const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  if (status !== gl.FRAMEBUFFER_COMPLETE) {
    if (depthRb) gl.deleteRenderbuffer(depthRb);
    gl.deleteFramebuffer(fbo);
    gl.deleteTexture(tex);
    throw new Error(`Incomplete framebuffer status: 0x${status.toString(16)}`);
  }
  return { tex, fbo, depthRb, width, height };
}

function destroyRT(gl: WebGL2RenderingContext, rt: RenderTarget | null): void {
  if (!rt) return;
  if (rt.depthRb) gl.deleteRenderbuffer(rt.depthRb);
  gl.deleteFramebuffer(rt.fbo);
  gl.deleteTexture(rt.tex);
}

function qualityToSize(q: QualityPreset): { w: number; h: number } {
  if (q === 0) return { w: 640, h: 360 };
  if (q === 1) return { w: 960, h: 540 };
  return { w: 1280, h: 720 };
}

function detectSoftwareRenderer(gl: WebGL2RenderingContext): boolean {
  try {
    const dbg = gl.getExtension("WEBGL_debug_renderer_info");
    if (!dbg) return false;
    const renderer = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || "");
    return /swiftshader|llvmpipe|softpipe|basic render driver|software/i.test(renderer);
  } catch {
    return false;
  }
}

export class WebGLEngine {
  private gl: WebGL2RenderingContext;
  private canvas: HTMLCanvasElement;
  private quadVao: WebGLVertexArrayObject;

  readonly isSoftwareRenderer: boolean;
  private useHalfFloatHdr = false;
  private hdrEncodeScale = 1.0;
  private hdrDecodeScale = 1.0;

  private simW = 1280;
  private simH = 720;
  private viewRect: ViewportRect = { x: 0, y: 0, width: 1280, height: 720 };

  // Persistent runtime programs (one-shot bake programs are deleted right after startup!)
  private progTerrainInit!: WebGLProgram;
  private progFluidVel!: WebGLProgram;
  private progFluidDye!: WebGLProgram;
  private progSandCa!: WebGLProgram;
  private progTerrainComposite!: WebGLProgram;
  private progEntity!: WebGLProgram;
  private progVfxQuad!: WebGLProgram;
  private progParticle!: WebGLProgram;
  private progBloomH!: WebGLProgram;
  private progTonemap!: WebGLProgram;

  // Persistent textures & FBOs
  private groundBaseRT: RenderTarget;
  private sandRT: [RenderTarget, RenderTarget];
  private sandParity = 0;

  private lightRT: RenderTarget;
  private velRT: [RenderTarget, RenderTarget];
  private velParity = 0;
  private dyeRT: [RenderTarget, RenderTarget];
  private dyeParity = 0;

  private spriteAlbedoTex: WebGLTexture;
  private spriteNormalTex: WebGLTexture;
  private chickenAlbedoTex: WebGLTexture;
  private chickenNormalTex: WebGLTexture;
  private bossAlbedoTex: WebGLTexture;
  private bossNormalTex: WebGLTexture;
  private currentGameMode: GameMode = GameMode.Classic;

  private hdrRT!: RenderTarget;
  private bloomRT!: RenderTarget;

  // Particle GPU buffers
  private partVao: WebGLVertexArrayObject;
  private partBuf: WebGLBuffer;
  private partData = new Float32Array(kMaxParticles * 8);
  private particles: Particle[] = [];
  private nextParticleSlot = 0;
  private ambientAccum = 0;

  // Reusable uniform staging buffers
  private emitPosBuf = new Float32Array(kMaxEmitters * 4);
  private emitMetaBuf = new Float32Array(kMaxEmitters * 4);
  private emitKindBuf = new Int32Array(kMaxEmitters);

  private lightPosRadBuf = new Float32Array(kMaxLights * 4);
  private lightColBuf = new Float32Array(kMaxLights * 4);

  private charPosBuf = new Float32Array(kMaxShadowChars * 4);
  private charMetaBuf = new Float32Array(kMaxShadowChars * 4);
  private bossHazPosDirBuf = new Float32Array(kMaxBossHazards * 4);
  private bossHazMetaBuf = new Float32Array(kMaxBossHazards * 4);
  private drawEntities: DrawableEntity[] = [];

  private frameIndex = 0;
  private simTime = 0;
  private uniformCache = new Map<WebGLProgram, Map<string, WebGLUniformLocation | null>>();

  private constructor(canvas: HTMLCanvasElement, gl: WebGL2RenderingContext) {
    this.canvas = canvas;
    this.gl = gl;
    this.isSoftwareRenderer = detectSoftwareRenderer(gl);

    const extFloat = gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float");
    if (extFloat) {
      try {
        const probe = createRT(gl, 8, 8, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, gl.LINEAR);
        destroyRT(gl, probe);
        this.useHalfFloatHdr = true;
      } catch {
        this.useHalfFloatHdr = false;
      }
    }
    this.hdrEncodeScale = this.useHalfFloatHdr ? 1.0 : 1.0 / 3.6;
    this.hdrDecodeScale = this.useHalfFloatHdr ? 1.0 : 3.6;

    const vao = gl.createVertexArray();
    if (!vao) throw new Error("Failed to create VAO");
    this.quadVao = vao;

    this.groundBaseRT = createRT(gl, kSandW, kSandH, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST);
    this.sandRT = [
      createRT(gl, kSandW, kSandH, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST),
      createRT(gl, kSandW, kSandH, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST),
    ];
    this.lightRT = createRT(gl, kFluidW, kFluidH, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
    this.velRT = [
      createRT(gl, kFluidW, kFluidH, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR),
      createRT(gl, kFluidW, kFluidH, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR),
    ];
    this.dyeRT = [
      createRT(gl, kFluidW, kFluidH, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR),
      createRT(gl, kFluidW, kFluidH, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR),
    ];

    this.spriteAlbedoTex = createTexture(gl, kAtlasW, kAtlasH, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
    this.spriteNormalTex = createTexture(gl, kAtlasW, kAtlasH, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
    this.chickenAlbedoTex = createTexture(gl, kAtlasW, kChickenAtlasH, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
    this.chickenNormalTex = createTexture(gl, kAtlasW, kChickenAtlasH, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
    this.bossAlbedoTex = createTexture(gl, kAtlasW, kBossAtlasH, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
    this.bossNormalTex = createTexture(gl, kAtlasW, kBossAtlasH, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);

    const pVao = gl.createVertexArray();
    const pBuf = gl.createBuffer();
    if (!pVao || !pBuf) throw new Error("Failed to create particle buffer");
    this.partVao = pVao;
    this.partBuf = pBuf;
    gl.bindVertexArray(this.partVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.partBuf);
    gl.bufferData(gl.ARRAY_BUFFER, this.partData.byteLength, gl.DYNAMIC_DRAW);
    const stride = 8 * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, stride, 3 * 4);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, stride, 7 * 4);
    gl.bindVertexArray(null);

    for (let i = 0; i < kMaxParticles; ++i) {
      this.particles.push({
        x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
        gravity: 0, drag: 1, life: 0, maxLife: 1,
        r: 1, g: 1, b: 1, size: 2, windAffected: false,
      });
    }
  }

  // Non-blocking async startup using KHR_parallel_shader_compile so Windows Chrome/ANGLE NEVER freezes!
  static async create(
    canvas: HTMLCanvasElement,
    initialQuality: QualityPreset = 2,
    onProgress?: (pct: number, msg: string) => void
  ): Promise<WebGLEngine> {
    onProgress?.(6, "Abriendo contexto WebGL2...");
    await yieldTick(0);

    const gl = canvas.getContext("webgl2", {
      antialias: false,
      alpha: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
      powerPreference: "high-performance",
    });
    if (!gl) {
      throw new Error("Tu navegador no soporta WebGL2. Activa aceleración por hardware o usa Chrome/Edge/Firefox/Safari reciente.");
    }

    const engine = new WebGLEngine(canvas, gl);
    const parallelExt = gl.getExtension("KHR_parallel_shader_compile") as ParallelCompileExt | null;

    const specs: ReadonlyArray<{ key: string; vs: string; fs: string }> = [
      { key: "terrain_init",      vs: QUAD_VS,     fs: TERRAIN_INIT_FS },
      { key: "lightmap_bake",     vs: QUAD_VS,     fs: LIGHTMAP_BAKE_FS },
      { key: "sprite_bake_hero",    vs: QUAD_VS,   fs: SPRITE_BAKE_HERO_FS },
      { key: "sprite_bake_lancer",  vs: QUAD_VS,   fs: SPRITE_BAKE_LANCER_FS },
      { key: "sprite_bake_heart",   vs: QUAD_VS,   fs: SPRITE_BAKE_HEART_FS },
      { key: "sprite_bake_chicken", vs: QUAD_VS,   fs: SPRITE_BAKE_CHICKEN_FS },
      { key: "sprite_bake_boss_c",  vs: QUAD_VS,   fs: SPRITE_BAKE_BOSS_CLASSIC_FS },
      { key: "sprite_bake_boss_e",  vs: QUAD_VS,   fs: SPRITE_BAKE_BOSS_ELECTRO_FS },
      { key: "sprite_outline",      vs: QUAD_VS,   fs: SPRITE_OUTLINE_FS },
      { key: "fluid_vel",         vs: QUAD_VS,     fs: FLUID_VEL_FS },
      { key: "fluid_dye",         vs: QUAD_VS,     fs: FLUID_DYE_FS },
      { key: "sand_ca",           vs: QUAD_VS,     fs: SAND_CA_FS },
      { key: "terrain_composite", vs: QUAD_VS,     fs: TERRAIN_COMPOSITE_FS },
      { key: "entity",            vs: ENTITY_VS,   fs: ENTITY_FS },
      { key: "vfx_quad",          vs: VFX_QUAD_VS, fs: VFX_QUAD_FS },
      { key: "particle",          vs: PARTICLE_VS, fs: PARTICLE_FS },
      { key: "bloom_h",           vs: QUAD_VS,     fs: BLOOM_H_FS },
      { key: "tonemap",           vs: QUAD_VS,     fs: TONEMAP_FS },
    ];

    const compiled = new Map<string, WebGLProgram>();

    if (parallelExt) {
      // Kick off all small shaders in parallel without blocking the main thread!
      onProgress?.(14, "Compilando shaders en paralelo...");
      const pending: PendingProgram[] = [];
      for (let i = 0; i < specs.length; ++i) {
        const s = specs[i];
        pending.push(beginLinkProgram(gl, s.vs, s.fs, s.key));
        if ((i & 3) === 3) await yieldTick(0);
      }

      const remaining = [...pending];
      const total = remaining.length;
      while (remaining.length > 0) {
        await yieldTick(12);
        for (let i = remaining.length - 1; i >= 0; --i) {
          const p = remaining[i];
          if (gl.getProgramParameter(p.prog, parallelExt.COMPLETION_STATUS_KHR)) {
            compiled.set(p.label, finishLinkProgram(gl, p));
            remaining.splice(i, 1);
          }
        }
        const done = total - remaining.length;
        onProgress?.(18 + (done / total) * 62, `Compilando shaders (${done}/${total})...`);
      }
    } else {
      // Fallback: compile & link 2 small shaders per event-loop tick so Chrome UI stays responsive!
      for (let i = 0; i < specs.length; ++i) {
        const s = specs[i];
        onProgress?.(14 + (i / specs.length) * 66, `Compilando shaders (${i + 1}/${specs.length})...`);
        if ((i & 1) === 0) await yieldTick(0);
        const p = beginLinkProgram(gl, s.vs, s.fs, s.key);
        compiled.set(s.key, finishLinkProgram(gl, p));
      }
    }

    engine.progTerrainInit      = compiled.get("terrain_init")!;
    engine.progFluidVel         = compiled.get("fluid_vel")!;
    engine.progFluidDye         = compiled.get("fluid_dye")!;
    engine.progSandCa           = compiled.get("sand_ca")!;
    engine.progTerrainComposite = compiled.get("terrain_composite")!;
    engine.progEntity           = compiled.get("entity")!;
    engine.progVfxQuad          = compiled.get("vfx_quad")!;
    engine.progParticle         = compiled.get("particle")!;
    engine.progBloomH           = compiled.get("bloom_h")!;
    engine.progTonemap          = compiled.get("tonemap")!;

    const progLightmapBake    = compiled.get("lightmap_bake")!;
    const progSpriteHero      = compiled.get("sprite_bake_hero")!;
    const progSpriteLancer    = compiled.get("sprite_bake_lancer")!;
    const progSpriteHeart     = compiled.get("sprite_bake_heart")!;
    const progSpriteChicken   = compiled.get("sprite_bake_chicken")!;
    const progSpriteBossC     = compiled.get("sprite_bake_boss_c")!;
    const progSpriteBossE     = compiled.get("sprite_bake_boss_e")!;
    const progSpriteOutline   = compiled.get("sprite_outline")!;

    // Bake sprite atlases cleanly in short per-row frames, then release one-shot bake programs!
    onProgress?.(84, "Horneando sprites HD-2D...");
    await engine.bakeSpritesOnce(
      progSpriteHero,
      progSpriteLancer,
      progSpriteHeart,
      progSpriteChicken,
      progSpriteBossC,
      progSpriteBossE,
      progSpriteOutline
    );
    gl.deleteProgram(progSpriteHero);
    gl.deleteProgram(progSpriteLancer);
    gl.deleteProgram(progSpriteHeart);
    gl.deleteProgram(progSpriteChicken);
    gl.deleteProgram(progSpriteBossC);
    gl.deleteProgram(progSpriteBossE);
    gl.deleteProgram(progSpriteOutline);

    onProgress?.(94, "Preparando iluminación y terreno...");
    await yieldTick(0);
    engine.bakeLightmapOnce(progLightmapBake);
    gl.deleteProgram(progLightmapBake);

    engine.setQualityPreset(initialQuality);
    engine.resetTerrain();
    onProgress?.(100, "¡Listo!");
    return engine;
  }

  private loc(prog: WebGLProgram, name: string): WebGLUniformLocation | null {
    let map = this.uniformCache.get(prog);
    if (!map) {
      map = new Map();
      this.uniformCache.set(prog, map);
    }
    if (!map.has(name)) {
      map.set(name, this.gl.getUniformLocation(prog, name));
    }
    return map.get(name) ?? null;
  }

  private drawQuad(): void {
    this.gl.bindVertexArray(this.quadVao);
    this.gl.drawArrays(this.gl.TRIANGLES, 0, 3);
  }

  private bindTex(unit: number, tex: WebGLTexture, prog: WebGLProgram, uniform: string): void {
    this.gl.activeTexture(this.gl.TEXTURE0 + unit);
    this.gl.bindTexture(this.gl.TEXTURE_2D, tex);
    this.gl.uniform1i(this.loc(prog, uniform), unit);
  }

  private async bakeSpritesOnce(
    progHero: WebGLProgram,
    progLancer: WebGLProgram,
    progHeart: WebGLProgram,
    progChicken: WebGLProgram,
    progBossClassic: WebGLProgram,
    progBossElectro: WebGLProgram,
    progOutline: WebGLProgram
  ): Promise<void> {
    const gl = this.gl;
    const rawAlbedoTex = createTexture(gl, kAtlasW, kAtlasH, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST);
    const fbo = gl.createFramebuffer();
    if (!fbo) throw new Error("Failed to create sprite bake FBO");
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, rawAlbedoTex, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, this.spriteNormalTex, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    const st = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    if (st !== gl.FRAMEBUFFER_COMPLETE) {
      gl.deleteFramebuffer(fbo);
      gl.deleteTexture(rawAlbedoTex);
      throw new Error(`Sprite MRT bake FBO incomplete: 0x${st.toString(16)}`);
    }

    gl.viewport(0, 0, kAtlasW, kAtlasH);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.SCISSOR_TEST);

    // Rows 0,1,2,7 -> Hero; Rows 3,4,5 -> Lancers; Row 6 -> Heart + Brazier + Tesla Pylon
    const rowPasses: ReadonlyArray<{ row: number; prog: WebGLProgram }> = [
      { row: 0, prog: progHero },
      { row: 1, prog: progHero },
      { row: 2, prog: progHero },
      { row: 7, prog: progHero },
      { row: 3, prog: progLancer },
      { row: 4, prog: progLancer },
      { row: 5, prog: progLancer },
      { row: 6, prog: progHeart },
    ];

    for (let i = 0; i < rowPasses.length; ++i) {
      const rp = rowPasses[i];
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.viewport(0, 0, kAtlasW, kAtlasH);
      gl.enable(gl.SCISSOR_TEST);
      gl.useProgram(rp.prog);
      gl.scissor(0, rp.row * 64, kAtlasW, 64);
      this.drawQuad();
      gl.flush();
      if ((i & 1) === 1) await yieldTick(0);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.viewport(0, 0, kAtlasW, kAtlasH);
    gl.disable(gl.SCISSOR_TEST);

    // Pass 2: Crisp 1-px dark pixel-art outline -> spriteAlbedoTex
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.spriteAlbedoTex, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, null, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
    gl.useProgram(progOutline);
    this.bindTex(0, rawAlbedoTex, progOutline, "uRawAlbedo");
    gl.uniform1i(this.loc(progOutline, "uIsChickenAtlas"), 0);
    gl.uniform1i(this.loc(progOutline, "uCellSize"), 64);
    this.drawQuad();

    gl.deleteTexture(rawAlbedoTex);

    // Mode B Robot Chicken Atlas (1024x256: rows 0..2 = 3 metallic variants, row 3 = X-Ray PCB)
    const rawChickenTex = createTexture(gl, kAtlasW, kChickenAtlasH, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, rawChickenTex, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, this.chickenNormalTex, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    gl.viewport(0, 0, kAtlasW, kChickenAtlasH);
    gl.enable(gl.SCISSOR_TEST);
    gl.useProgram(progChicken);
    for (let row = 0; row < 4; ++row) {
      gl.scissor(0, row * 64, kAtlasW, 64);
      this.drawQuad();
      gl.flush();
      if ((row & 1) === 1) await yieldTick(0);
    }
    gl.disable(gl.SCISSOR_TEST);

    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.chickenAlbedoTex, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, null, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
    gl.useProgram(progOutline);
    this.bindTex(0, rawChickenTex, progOutline, "uRawAlbedo");
    gl.uniform1i(this.loc(progOutline, "uIsChickenAtlas"), 1);
    gl.uniform1i(this.loc(progOutline, "uCellSize"), 64);
    this.drawQuad();
    gl.deleteTexture(rawChickenTex);

    // Boss 128x128 Atlas (1024x256: band 0 = IGNIS REX, band 1 = VOLT-REX MK.IX)
    const rawBossTex = createTexture(gl, kAtlasW, kBossAtlasH, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, rawBossTex, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, this.bossNormalTex, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    gl.viewport(0, 0, kAtlasW, kBossAtlasH);
    gl.enable(gl.SCISSOR_TEST);
    gl.useProgram(progBossClassic);
    gl.scissor(0, 0, kAtlasW, 128);
    this.drawQuad();
    gl.flush();
    await yieldTick(0);
    gl.useProgram(progBossElectro);
    gl.scissor(0, 128, kAtlasW, 128);
    this.drawQuad();
    gl.flush();
    gl.disable(gl.SCISSOR_TEST);

    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.bossAlbedoTex, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, null, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
    gl.useProgram(progOutline);
    this.bindTex(0, rawBossTex, progOutline, "uRawAlbedo");
    gl.uniform1i(this.loc(progOutline, "uIsChickenAtlas"), 2);
    gl.uniform1i(this.loc(progOutline, "uCellSize"), 128);
    this.drawQuad();

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fbo);
    gl.deleteTexture(rawBossTex);
  }

  private bakeLightmapOnce(progLightmapBake: WebGLProgram): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.lightRT.fbo);
    gl.viewport(0, 0, kFluidW, kFluidH);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(progLightmapBake);
    this.drawQuad();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  setQualityPreset(q: QualityPreset): void {
    const { w, h } = qualityToSize(q);
    if (this.hdrRT && this.simW === w && this.simH === h) return;
    this.simW = w;
    this.simH = h;

    const gl = this.gl;
    destroyRT(gl, this.hdrRT ?? null);
    destroyRT(gl, this.bloomRT ?? null);

    const iFmt = this.useHalfFloatHdr ? gl.RGBA16F : gl.RGBA8;
    const tFmt = this.useHalfFloatHdr ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
    this.hdrRT = createRT(gl, w, h, iFmt, gl.RGBA, tFmt, gl.LINEAR, true);
    this.bloomRT = createRT(gl, Math.max(1, w >> 1), Math.max(1, h >> 1), iFmt, gl.RGBA, tFmt, gl.LINEAR, false);

    this.canvas.width = w;
    this.canvas.height = h;
    this.updateLayout();
  }

  updateLayout(): ViewportRect {
    const winW = Math.max(1, window.innerWidth);
    const winH = Math.max(1, window.innerHeight);
    const targetAspect = 16 / 9;
    const curAspect = winW / winH;

    let vw = winW;
    let vh = winH;
    let vx = 0;
    let vy = 0;
    if (curAspect > targetAspect) {
      vw = Math.round(winH * targetAspect);
      vx = Math.round((winW - vw) * 0.5);
    } else {
      vh = Math.round(winW / targetAspect);
      vy = Math.round((winH - vh) * 0.5);
    }
    this.viewRect = { x: vx, y: vy, width: vw, height: vh };
    this.canvas.style.left = `${vx}px`;
    this.canvas.style.top = `${vy}px`;
    this.canvas.style.width = `${vw}px`;
    this.canvas.style.height = `${vh}px`;
    return this.viewRect;
  }

  get viewportRect(): ViewportRect {
    return this.viewRect;
  }

  get internalResolution(): { width: number; height: number } {
    return { width: this.simW, height: this.simH };
  }

  get hdrModeLabel(): string {
    return this.useHalfFloatHdr ? "HDR16F" : "HDR8";
  }

  resetTerrain(mode?: GameMode): void {
    if (mode !== undefined) {
      this.currentGameMode = mode;
    }
    const gl = this.gl;
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(this.progTerrainInit);
    gl.uniform1i(this.loc(this.progTerrainInit, "uGameMode"), this.currentGameMode);
    for (const rt of [this.groundBaseRT, this.sandRT[0], this.sandRT[1]]) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, rt.fbo);
      gl.viewport(0, 0, kSandW, kSandH);
      this.drawQuad();
    }
    for (let i = 0; i < 2; ++i) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.velRT[i].fbo);
      gl.viewport(0, 0, kFluidW, kFluidH);
      gl.clearColor(0.5, 0.5, 0.0, 1.0);
      gl.clear(gl.COLOR_BUFFER_BIT);

      gl.bindFramebuffer(gl.FRAMEBUFFER, this.dyeRT[i].fbo);
      gl.viewport(0, 0, kFluidW, kFluidH);
      gl.clearColor(0.0, 0.0, 0.0, 0.0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.sandParity = 0;
    this.velParity = 0;
    this.dyeParity = 0;
    for (const p of this.particles) p.life = 0;
  }

  screenToArena(clientX: number, clientY: number): Vec2 {
    const r = this.viewRect;
    const sx = (clientX - r.x) / Math.max(1, r.width);
    const sy = (clientY - r.y) / Math.max(1, r.height);
    const tNorm = (sy - kCamTopY) / (kCamBotY - kCamTopY);
    const denom = Math.max(0.08, kCamD1 + tNorm * (kCamD0 - kCamD1));
    const v = (tNorm * kCamD0) / denom;
    const d = kCamD0 + (kCamD1 - kCamD0) * v;
    const u = 0.5 + (sx - 0.5) * (d / kCamScaleX);
    return {
      x: Math.max(0, Math.min(kArenaW, u * kArenaW)),
      y: Math.max(0, Math.min(kArenaH, v * kArenaH)),
    };
  }

  arenaToScreen(pos: Vec2, z = 0): Vec2 {
    const r = this.viewRect;
    const u = pos.x / kArenaW;
    const v = pos.y / kArenaH;
    const cv = Math.max(-0.35, Math.min(1.35, v));
    const d = kCamD0 + (kCamD1 - kCamD0) * cv;
    const invD = 1 / Math.max(0.25, d);
    const sx = 0.5 + (u - 0.5) * (kCamScaleX * invD);
    const tNorm = (v * kCamD1) * invD;
    const sy = kCamTopY + (kCamBotY - kCamTopY) * tNorm - (z / kArenaH) * (kCamLiftZ * invD);
    return {
      x: r.x + sx * r.width,
      y: r.y + sy * r.height,
    };
  }

  private spawnParticle(
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    gravity: number, drag: number, life: number,
    r: number, g: number, b: number, size: number,
    windAffected = true
  ): void {
    const p = this.particles[this.nextParticleSlot];
    this.nextParticleSlot = (this.nextParticleSlot + 1) % kMaxParticles;
    p.x = x; p.y = y; p.z = z;
    p.vx = vx; p.vy = vy; p.vz = vz;
    p.gravity = gravity; p.drag = drag;
    p.life = life; p.maxLife = life;
    p.r = r; p.g = g; p.b = b; p.size = size;
    p.windAffected = windAffected;
  }

  private spawnParticlesFromEvents(events: readonly VisualEvent[], dt: number, gameMode: GameMode): void {
    const isElectro = gameMode === GameMode.ElectroCoop;
    this.ambientAccum += dt;
    while (this.ambientAccum >= 0.032) {
      this.ambientAccum -= 0.032;
      if (isElectro) {
        // Mode B Substation: localized Tesla coil sparks + transformer vent steam
        const b = kBrazierPos[Math.floor(Math.random() * kBrazierPos.length)];
        const isCyan = (Math.floor(Math.random() * 2) === 0);
        this.spawnParticle(
          b.x + (Math.random() - 0.5) * 10,
          b.y + (Math.random() - 0.5) * 8,
          24 + Math.random() * 8,
          (Math.random() - 0.5) * 42,
          (Math.random() - 0.5) * 34,
          14 + Math.random() * 26,
          45, 0.91, 0.22 + Math.random() * 0.20,
          isCyan ? 0.42 : 2.35, isCyan ? 1.85 : 1.45, isCyan ? 3.10 : 0.28, 2.0, false
        );
        if (Math.random() < 0.42) {
          this.spawnParticle(
            182 + Math.random() * 140,
            24 + Math.random() * 26,
            22 + Math.random() * 10,
            10 + Math.random() * 18,
            -8 - Math.random() * 12,
            18 + Math.random() * 20,
            -6, 0.96, 0.72 + Math.random() * 0.45,
            0.78, 0.88, 0.96, 3.6, false
          );
        }
      } else {
        // Mode A Sanctuary: waterfall mist, brazier embers, fireflies & gentle cleansing breeze motes
        const ang = Math.random() * Math.PI * 2;
        const rad = Math.random() * 16;
        this.spawnParticle(
          246 + Math.cos(ang) * rad,
          71 + Math.sin(ang) * rad * 0.45,
          2 + Math.random() * 8,
          (Math.random() - 0.5) * 16,
          (Math.random() - 0.4) * 12,
          16 + Math.random() * 20,
          55, 0.92, 0.32 + Math.random() * 0.26,
          0.48, 0.85, 0.95, 2.3 + Math.random() * 1.1, false
        );
        const b = kBrazierPos[Math.floor(Math.random() * kBrazierPos.length)];
        this.spawnParticle(
          b.x + (Math.random() - 0.5) * 9,
          b.y + (Math.random() - 0.5) * 7,
          16 + Math.random() * 6,
          (Math.random() - 0.5) * 14,
          -6 - Math.random() * 14,
          24 + Math.random() * 24,
          -4, 0.97, 0.65 + Math.random() * 0.45,
          2.1, 0.88, 0.16, 2.2, false
        );
        if (Math.random() < 0.36) {
          this.spawnParticle(
            70 + Math.random() * 820,
            60 + Math.random() * 420,
            8 + Math.random() * 26,
            (Math.random() - 0.5) * 18,
            (Math.random() - 0.5) * 14,
            (Math.random() - 0.5) * 6,
            0, 0.99, 2.2 + Math.random() * 2.2,
            0.95, 1.55, 0.62, 2.3, false
          );
        }
        // Subtle cleansing breeze mote gliding downwind
        if (Math.random() < 0.24) {
          this.spawnParticle(
            24 + Math.random() * 860,
            40 + Math.random() * 450,
            4 + Math.random() * 14,
            74 + Math.random() * 34,
            22 + Math.random() * 16,
            4 + Math.random() * 8,
            0, 0.985, 0.95 + Math.random() * 0.70,
            0.68, 0.96, 0.74, 1.7, true
          );
        }
      }
    }

    for (const ev of events) {
      if (ev.kind === VisualEventKind.FireballTrail) {
        for (let k = 0; k < 3; ++k) {
          this.spawnParticle(
            ev.pos.x + (Math.random() - 0.5) * 9,
            ev.pos.y + (Math.random() - 0.5) * 9,
            12 + Math.random() * 6,
            -ev.dir.x * (35 + Math.random() * 30) + (Math.random() - 0.5) * 46,
            -ev.dir.y * (35 + Math.random() * 30) + (Math.random() - 0.5) * 46,
            18 + Math.random() * 32,
            68, 0.92, 0.26 + Math.random() * 0.22,
            2.5, 1.05, 0.24, 2.8, true
          );
        }
      } else if (ev.kind === VisualEventKind.WaterWaveTrail || ev.kind === VisualEventKind.RicochetTrail) {
        const isBounce = ev.kind === VisualEventKind.RicochetTrail;
        for (let k = 0; k < 2; ++k) {
          this.spawnParticle(
            ev.pos.x + (Math.random() - 0.5) * 7,
            ev.pos.y + (Math.random() - 0.5) * 7,
            11 + Math.random() * 6,
            -ev.dir.x * 38 + (Math.random() - 0.5) * 36,
            -ev.dir.y * 38 + (Math.random() - 0.5) * 36,
            14 + Math.random() * 22,
            80, 0.92, 0.20 + Math.random() * 0.16,
            isBounce ? 0.45 : 0.36, isBounce ? 2.15 : 1.55, isBounce ? 3.05 : 2.35, 2.4, true
          );
        }
      } else if (ev.kind === VisualEventKind.RainFall) {
        const count = Math.min(24, Math.max(8, Math.round(ev.radius * 0.14)));
        for (let k = 0; k < count; ++k) {
          const a = Math.random() * Math.PI * 2;
          const r = Math.sqrt(Math.random()) * ev.radius * 0.95;
          this.spawnParticle(
            ev.pos.x + Math.cos(a) * r,
            ev.pos.y + Math.sin(a) * r,
            18 + Math.random() * 75,
            12 + (Math.random() - 0.5) * 14,
            16 + (Math.random() - 0.5) * 14,
            -145 - Math.random() * 85,
            220, 0.97, 0.22 + Math.random() * 0.16,
            0.55, 1.05, 1.55, 2.1, false
          );
        }
      } else if (ev.kind === VisualEventKind.ShortCircuitBlast) {
        // Compact high-voltage cyan micro-sparks & brief dark scorch flakes (wind-swept!)
        const jetBase = Math.random() * Math.PI * 2;
        for (let k = 0; k < 56; ++k) {
          const a = (k % 5) * ((Math.PI * 2) / 5) + jetBase + (Math.random() - 0.5) * 0.65;
          const spd = 48 + Math.pow(Math.random(), 0.7) * 175;
          const roll = Math.random();
          const isWhite = roll < 0.26;
          const isCyan = !isWhite && roll < 0.78;
          this.spawnParticle(
            ev.pos.x + Math.cos(a) * (2 + Math.random() * 5),
            ev.pos.y + Math.sin(a) * (2 + Math.random() * 5),
            9 + Math.random() * 12,
            Math.cos(a) * spd + ev.dir.x * 45,
            Math.sin(a) * spd + ev.dir.y * 45,
            52 + Math.random() * 98,
            220, 0.92, 0.26 + Math.random() * 0.30,
            isWhite ? 2.95 : isCyan ? 0.32 : 2.35,
            isWhite ? 3.25 : isCyan ? 1.85 : 1.38,
            isWhite ? 3.55 : isCyan ? 3.15 : 0.26,
            2.1 + Math.random() * 1.1, true
          );
        }
      } else if (
        ev.kind === VisualEventKind.PickupTreasure ||
        ev.kind === VisualEventKind.PickupAttack ||
        ev.kind === VisualEventKind.PickupControl ||
        ev.kind === VisualEventKind.PickupTempo
      ) {
        // Tight enemy-death-style 5-jet kinetic burst matching orb group palette (ZERO confetti!)
        const isMajor = ev.strength >= 1.15;
        const count = isMajor ? 58 : 34;
        const jetBase = Math.random() * Math.PI * 2;
        const grp = ev.kind - VisualEventKind.PickupTreasure;
        for (let k = 0; k < count; ++k) {
          const a = (k % 5) * ((Math.PI * 2) / 5) + jetBase + (Math.random() - 0.5) * 0.52;
          const spd = (isMajor ? 52 : 36) + Math.pow(Math.random(), 0.7) * (isMajor ? 165 : 115);
          const hot = Math.random() < 0.32;
          let pr = 2.6, pg = 1.9, pb = 0.35;
          if (grp === 0) {
            pr = hot ? 3.1 : 2.45; pg = hot ? 2.85 : 1.72; pb = hot ? 1.65 : 0.22;
          } else if (grp === 1) {
            pr = hot ? 3.1 : 2.55; pg = hot ? 2.45 : 0.78; pb = hot ? 1.35 : 0.14;
          } else if (grp === 2) {
            pr = hot ? 2.75 : 0.38; pg = hot ? 3.05 : 1.88; pb = hot ? 3.25 : 2.95;
          } else {
            const em = (k & 1) === 0;
            pr = hot ? 2.65 : em ? 0.28 : 1.65;
            pg = hot ? 3.05 : em ? 2.25 : 0.58;
            pb = hot ? 2.70 : em ? 1.35 : 2.75;
          }
          this.spawnParticle(
            ev.pos.x + Math.cos(a) * (2 + Math.random() * 4),
            ev.pos.y + Math.sin(a) * (2 + Math.random() * 4),
            12 + Math.random() * 8,
            Math.cos(a) * spd,
            Math.sin(a) * spd,
            52 + Math.random() * 92,
            235, 0.92,
            0.24 + Math.random() * 0.28,
            pr, pg, pb,
            (isMajor ? 2.5 : 2.1) + Math.random() * 1.1, true
          );
        }
      } else if (ev.kind === VisualEventKind.FireballExplode || ev.kind === VisualEventKind.PlayerHit) {
        // Punchy Desktop-grade kinetic hit sparks blasting forward through target!
        const count = ev.kind === VisualEventKind.PlayerHit ? 78 : 56;
        const jetBase = Math.random() * Math.PI * 2;
        const numJets = 5;
        for (let k = 0; k < count; ++k) {
          const useJet = Math.random() < 0.72;
          const a = useJet
            ? jetBase + (k % numJets) * ((Math.PI * 2) / numJets) + (Math.random() - 0.5) * 0.48
            : Math.random() * Math.PI * 2;
          const spd = 55 + Math.pow(Math.random(), 0.72) * 195;
          const roll = Math.random();
          const isWhite = roll < 0.24;
          const isHot = !isWhite && roll < 0.68;
          this.spawnParticle(
            ev.pos.x + Math.cos(a) * (2 + Math.random() * 5),
            ev.pos.y + Math.sin(a) * (2 + Math.random() * 5),
            10 + Math.random() * 9,
            Math.cos(a) * spd + ev.dir.x * (95 + Math.random() * 115),
            Math.sin(a) * spd + ev.dir.y * (95 + Math.random() * 115),
            48 + Math.random() * 105,
            245, 0.92,
            0.24 + Math.random() * 0.28,
            isWhite ? 3.2 : isHot ? 2.65 : 2.15,
            isWhite ? 2.85 : isHot ? 1.48 : 0.46,
            isWhite ? 1.65 : isHot ? 0.26 : 0.05,
            2.4 + Math.random() * 1.4, true
          );
        }
      } else if (ev.kind === VisualEventKind.NpcDeath) {
        // Dense ballistic fiery detonation matching Desktop Vulkan: cinders, charcoal flakes & armor shards — swept away by the breeze!
        const jetBase = Math.random() * Math.PI * 2;
        const numJets = 5;
        for (let k = 0; k < 88; ++k) {
          const useJet = Math.random() < 0.66;
          const a = useJet
            ? jetBase + (k % numJets) * ((Math.PI * 2) / numJets) + (Math.random() - 0.5) * 0.60
            : Math.random() * Math.PI * 2;
          const spd = 42 + Math.pow(Math.random(), 0.68) * 215;
          const roll = Math.random();
          const isAsh = roll < 0.34;
          const isEmber = !isAsh && roll < 0.74;
          const isBronze = !isAsh && !isEmber && roll < 0.88;
          this.spawnParticle(
            ev.pos.x + Math.cos(a) * (2 + Math.random() * 7),
            ev.pos.y + Math.sin(a) * (2 + Math.random() * 7),
            7 + Math.random() * 15,
            Math.cos(a) * spd + ev.dir.x * (68 + Math.random() * 105),
            Math.sin(a) * spd + ev.dir.y * (68 + Math.random() * 105),
            65 + Math.random() * 135,
            isAsh ? 155 : 275,
            isAsh ? 0.91 : 0.93,
            0.44 + Math.random() * 0.48,
            isAsh ? 0.42 : isEmber ? 2.45 : isBronze ? 1.05 : 1.55,
            isAsh ? 0.38 : isEmber ? 0.82 : isBronze ? 0.70 : 0.16,
            isAsh ? 0.36 : isEmber ? 0.12 : isBronze ? 0.30 : 0.16,
            isAsh ? 3.2 : 2.4 + Math.random() * 1.4, true
          );
        }
      } else if (ev.kind === VisualEventKind.LolFlash) {
        for (let ptIdx = 0; ptIdx < 2; ++ptIdx) {
          const pt = ptIdx === 0 ? ev.prevPos : ev.pos;
          for (let k = 0; k < 22; ++k) {
            const a = Math.random() * Math.PI * 2;
            const spd = 35 + Math.random() * 145;
            this.spawnParticle(
              pt.x, pt.y, 12 + Math.random() * 10,
              Math.cos(a) * spd, Math.sin(a) * spd, 28 + Math.random() * 68,
              90, 0.92, 0.28 + Math.random() * 0.24,
              2.6, 2.25, 0.65, 3.0
            );
          }
        }
      } else if (ev.kind === VisualEventKind.FlashOrigin || ev.kind === VisualEventKind.FlashDest) {
        const pt = ev.kind === VisualEventKind.FlashOrigin ? ev.prevPos : ev.pos;
        for (let k = 0; k < 18; ++k) {
          const a = Math.random() * Math.PI * 2;
          const spd = 40 + Math.random() * 120;
          this.spawnParticle(
            pt.x, pt.y, 10 + Math.random() * 12,
            Math.cos(a) * spd, Math.sin(a) * spd, 32 + Math.random() * 65,
            110, 0.93, 0.30 + Math.random() * 0.24,
            0.42, 1.95, 2.65, 2.8
          );
        }
      } else if (ev.kind === VisualEventKind.ChaosExplosion) {
        for (let k = 0; k < 72; ++k) {
          const a = Math.random() * Math.PI * 2;
          const spd = 80 + Math.random() * 240;
          this.spawnParticle(
            ev.pos.x, ev.pos.y, 10 + Math.random() * 10,
            Math.cos(a) * spd, Math.sin(a) * spd, 60 + Math.random() * 130,
            180, 0.94, 0.45 + Math.random() * 0.45,
            2.6, 0.85 + Math.random() * 0.85, 0.14, 3.8
          );
        }
      } else if (ev.kind === VisualEventKind.WaterEvaporate) {
        for (let k = 0; k < 48; ++k) {
          const a = Math.random() * Math.PI * 2;
          const rad = Math.random() * ev.radius * 0.85;
          this.spawnParticle(
            ev.pos.x + Math.cos(a) * rad,
            ev.pos.y + Math.sin(a) * rad,
            2 + Math.random() * 10,
            (Math.random() - 0.5) * 38,
            -18 - Math.random() * 32,
            45 + Math.random() * 75,
            -14, 0.95, 0.55 + Math.random() * 0.48,
            1.15, 1.32, 1.42, 5.2
          );
        }
      } else if (ev.kind === VisualEventKind.ReviveExplosion) {
        for (let k = 0; k < 64; ++k) {
          const a = Math.random() * Math.PI * 2;
          const spd = 90 + Math.random() * 260;
          this.spawnParticle(
            ev.pos.x, ev.pos.y, 12 + Math.random() * 10,
            Math.cos(a) * spd, Math.sin(a) * spd, 50 + Math.random() * 110,
            140, 0.94, 0.42 + Math.random() * 0.36,
            0.48, 2.05, 3.0, 3.6
          );
        }
      } else if (ev.kind === VisualEventKind.HeartSpawn || ev.kind === VisualEventKind.HeartPickup) {
        const count = ev.kind === VisualEventKind.HeartPickup ? 44 : 20;
        for (let k = 0; k < count; ++k) {
          const a = Math.random() * Math.PI * 2;
          const spd = 30 + Math.random() * 150;
          const gold = k % 2 === 0;
          this.spawnParticle(
            ev.pos.x, ev.pos.y, 12 + Math.random() * 10,
            Math.cos(a) * spd, Math.sin(a) * spd, 45 + Math.random() * 90,
            130, 0.94, 0.40 + Math.random() * 0.35,
            gold ? 2.4 : 2.3, gold ? 1.85 : 0.22, gold ? 0.35 : 0.58, 3.2
          );
        }
      } else if (
        ev.kind === VisualEventKind.BossSpawn ||
        ev.kind === VisualEventKind.BossImpact ||
        ev.kind === VisualEventKind.CastigoSmite ||
        ev.kind === VisualEventKind.BossDeath
      ) {
        const isSmite = ev.kind === VisualEventKind.CastigoSmite || ev.kind === VisualEventKind.BossDeath;
        const count = isSmite ? 96 : ev.kind === VisualEventKind.BossSpawn ? 68 : 42;
        for (let k = 0; k < count; ++k) {
          const a = Math.random() * Math.PI * 2;
          const spd = (isSmite ? 70 : 48) + Math.random() * (isSmite ? 245 : 175);
          const hot = k % 3 === 0;
          const r = isSmite ? (hot ? 3.2 : 2.7) : isElectro ? (hot ? 2.9 : 0.32) : (hot ? 3.1 : 2.45);
          const g = isSmite ? (hot ? 3.0 : 2.0) : isElectro ? (hot ? 3.2 : 1.85) : (hot ? 2.3 : 0.72);
          const b = isSmite ? (hot ? 2.2 : 0.38) : isElectro ? (hot ? 3.6 : 3.2) : (hot ? 1.2 : 0.14);
          this.spawnParticle(
            ev.pos.x + (Math.random() - 0.5) * 14,
            ev.pos.y + (Math.random() - 0.5) * 14,
            10 + Math.random() * (isSmite ? 60 : 24),
            Math.cos(a) * spd,
            Math.sin(a) * spd,
            55 + Math.random() * (isSmite ? 170 : 110),
            190, 0.93, 0.34 + Math.random() * 0.42,
            r, g, b, isSmite ? 3.6 : 2.8, true
          );
        }
      } else if (ev.kind === VisualEventKind.BossSafeRevive) {
        for (let k = 0; k < 36; ++k) {
          const a = Math.random() * Math.PI * 2;
          const spd = 40 + Math.random() * 145;
          const gold = k % 3 === 0;
          this.spawnParticle(
            ev.pos.x, ev.pos.y, 12 + Math.random() * 16,
            Math.cos(a) * spd, Math.sin(a) * spd, 40 + Math.random() * 85,
            110, 0.93, 0.32 + Math.random() * 0.28,
            gold ? 2.4 : 0.38, gold ? 2.1 : 1.85, gold ? 0.65 : 2.95, 2.9, false
          );
        }
      }
    }
  }

  private stepAndUploadParticles(dt: number): number {
    let aliveCount = 0;
    const dampBase = Math.max(0.001, dt * 60);
    // Gentle rolling diagonal breeze so post-kill flakes & cinders visibly drift downwind and vanish cleanly!
    const gustPhase = this.simTime * 0.48;
    const wx = 0.90;
    const wy = 0.30 + 0.22 * Math.sin(gustPhase);
    const wLen = Math.hypot(wx, wy) || 1;
    const windDirX = wx / wLen;
    const windDirY = wy / wLen;

    for (let i = 0; i < kMaxParticles; ++i) {
      const p = this.particles[i];
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) continue;

      if (p.windAffected && dt > 0) {
        const lifeT = Math.max(0, Math.min(1, p.life / Math.max(0.01, p.maxLife)));
        const gustWave = 0.72 + 0.42 * Math.sin(p.x * 0.011 + p.y * 0.008 - this.simTime * 2.1);
        const breezeForce = (118 + (1 - lifeT) * 145) * gustWave;
        p.vx += windDirX * breezeForce * dt;
        p.vy += windDirY * breezeForce * dt;
      }

      const d = Math.pow(p.drag, dampBase);
      p.vx *= d;
      p.vy *= d;
      p.vz -= p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.z < 0.5) {
        p.z = 0.5;
        p.vz = Math.abs(p.vz) * 0.32;
        p.vx *= 0.76;
        p.vy *= 0.76;
        // Grounded flakes get lifted gently downwind and vanish swiftly
        if (p.windAffected) {
          p.vx += windDirX * 52 * dt;
          p.vy += windDirY * 52 * dt;
          p.life -= dt * 0.55;
        }
      }

      const alpha = Math.max(0, Math.min(1, p.life / p.maxLife));
      const base = aliveCount * 8;
      this.partData[base + 0] = p.x;
      this.partData[base + 1] = p.y;
      this.partData[base + 2] = p.z;
      this.partData[base + 3] = p.r;
      this.partData[base + 4] = p.g;
      this.partData[base + 5] = p.b;
      this.partData[base + 6] = alpha * 0.88;
      this.partData[base + 7] = p.size * (0.55 + 0.45 * alpha);
      ++aliveCount;
    }

    if (aliveCount > 0) {
      const gl = this.gl;
      gl.bindBuffer(gl.ARRAY_BUFFER, this.partBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.partData.subarray(0, aliveCount * 8));
    }
    return aliveCount;
  }

  private packDynamicLights(world: ArenaWorld): number {
    let count = 0;
    const addLight = (x: number, y: number, maxR: number, attR: number, r: number, g: number, b: number) => {
      if (count >= kMaxLights) return;
      const o = count * 4;
      this.lightPosRadBuf[o + 0] = x;
      this.lightPosRadBuf[o + 1] = y;
      this.lightPosRadBuf[o + 2] = maxR;
      this.lightPosRadBuf[o + 3] = attR;
      this.lightColBuf[o + 0] = r;
      this.lightColBuf[o + 1] = g;
      this.lightColBuf[o + 2] = b;
      this.lightColBuf[o + 3] = 0;
      ++count;
    };

    const p = world.player;
    const flashAlpha = Math.min(1, p.flashGhostTimer / 0.42);
    const lolAlpha = Math.min(1, p.lolFlashTimer / 0.46);
    const chaosAlpha = Math.min(1, p.chaosRingTimer / 0.58);
    const reviveAlpha = Math.min(1, p.reviveAnimTimer / 1.15);

    if (world.isAlive) {
      addLight(p.pos.x, p.pos.y, 140, 46, 0.14 * 0.42, 0.36 * 0.42, 0.62 * 0.42);
    }
    if (world.isBossActive) {
      const b = world.boss;
      const elec = b.kind === BossKind.VoltMechaRooster;
      if (b.castigoBeamTimer > 0.01) {
        const sm = Math.min(1, b.castigoBeamTimer / 0.95);
        addLight(b.castigoBeamPos.x, b.castigoBeamPos.y, 440, 145, 2.45 * sm, 2.05 * sm, 0.65 * sm);
      } else {
        const pulse = (0.85 + 0.25 * Math.sin(this.simTime * (b.executeReady ? 12 : 5))) * (b.executeReady ? 1.45 : 1.05);
        addLight(
          b.pos.x, b.pos.y, 280, 92,
          (b.executeReady ? 1.85 : elec ? 0.28 : 1.85) * pulse,
          (b.executeReady ? 1.45 : elec ? 1.35 : 0.55) * pulse,
          (b.executeReady ? 0.28 : elec ? 2.25 : 0.14) * pulse
        );
      }
      for (const bp of world.bossProjectiles) {
        if (count >= kMaxLights - 2) break;
        const isE = bp.style === 3;
        addLight(bp.pos.x, bp.pos.y, 165, 44, isE ? 0.28 : 1.85, isE ? 1.45 : 0.52, isE ? 2.35 : 0.12);
      }
    }
    if (chaosAlpha > 0.02) {
      if (world.isElectroCoop) {
        addLight(p.chaosRingPos.x, p.chaosRingPos.y, world.config.rBlastRadius * 1.35, 110,
          0.35 * 1.45 * chaosAlpha, 1.55 * 1.45 * chaosAlpha, 2.65 * 1.45 * chaosAlpha);
      } else {
        addLight(p.chaosRingPos.x, p.chaosRingPos.y, world.config.rBlastRadius * 1.35, 95,
          1.85 * 1.35 * chaosAlpha, 0.52 * 1.35 * chaosAlpha, 0.12 * 1.35 * chaosAlpha);
      }
    }
    if (reviveAlpha > 0.02) {
      addLight(p.revivePos.x, p.revivePos.y, 480, 155,
        0.32 * 1.75 * reviveAlpha, 1.45 * 1.75 * reviveAlpha, 2.35 * 1.75 * reviveAlpha);
    }
    if (lolAlpha > 0.02) {
      const s = 1.25 * lolAlpha;
      addLight(p.lolFlashDestPos.x, p.lolFlashDestPos.y, 195, 48, 1.85 * s, 1.55 * s, 0.48 * s);
      addLight(p.lolFlashOriginPos.x, p.lolFlashOriginPos.y, 195, 48, 1.85 * s, 1.55 * s, 0.48 * s);
    }
    if (flashAlpha > 0.02) {
      const s = 1.15 * flashAlpha;
      addLight(p.pos.x, p.pos.y, 210, 58, 0.35 * s, 1.45 * s, 2.25 * s);
      addLight(p.flashGhostPos.x, p.flashGhostPos.y, 210, 58, 0.35 * s, 1.45 * s, 2.25 * s);
    }
    if (world.heartPickup.active) {
      const pulse = (0.85 + 0.35 * Math.sin(this.simTime * 6.5)) * 1.35;
      addLight(world.heartPickup.pos.x, world.heartPickup.pos.y, 240, 75,
        (1.95 * 0.65 + 1.85 * 0.35) * pulse,
        (0.16 * 0.65 + 1.25 * 0.35) * pulse,
        (0.42 * 0.65 + 0.25 * 0.35) * pulse);
    }
    // Pickup detonation lights
    for (const b of world.pickupBursts) {
      if (count >= kMaxLights) break;
      const fade = Math.max(0, 1 - b.age / Math.max(0.01, b.duration));
      const s = 1.35 * fade * b.scale;
      if (b.group === PickupGroup.Treasure) addLight(b.pos.x, b.pos.y, 210, 62, 1.95 * s, 1.45 * s, 0.24 * s);
      else if (b.group === PickupGroup.Attack) addLight(b.pos.x, b.pos.y, 210, 62, 2.05 * s, 0.62 * s, 0.16 * s);
      else if (b.group === PickupGroup.Control) addLight(b.pos.x, b.pos.y, 210, 62, 0.36 * s, 1.52 * s, 2.35 * s);
      else addLight(b.pos.x, b.pos.y, 210, 62, 0.52 * s, 1.95 * s, 1.25 * s);
    }
    // Floating orb ground illumination (limit to avoid starving projectiles)
    for (const pk of world.floorPickups) {
      if (count >= kMaxLights - 2) break;
      const meta = findPickupMeta(pk.kind);
      const grp = meta ? meta.group : PickupGroup.Treasure;
      const isCoin = pk.kind === PickupKind.GoldCoins;
      const pulse = (0.85 + 0.22 * Math.sin(this.simTime * 5.2 + pk.id)) * (isCoin ? 0.52 : 0.92);
      const rad = isCoin ? 92 : 148;
      const att = isCoin ? 34 : 52;
      if (grp === PickupGroup.Treasure) addLight(pk.pos.x, pk.pos.y, rad, att, 1.75 * pulse, 1.25 * pulse, 0.18 * pulse);
      else if (grp === PickupGroup.Attack) addLight(pk.pos.x, pk.pos.y, rad, att, 1.85 * pulse, 0.62 * pulse, 0.14 * pulse);
      else if (grp === PickupGroup.Control) addLight(pk.pos.x, pk.pos.y, rad, att, 0.30 * pulse, 1.38 * pulse, 2.15 * pulse);
      else addLight(pk.pos.x, pk.pos.y, rad, att, 0.42 * pulse, 1.82 * pulse, 1.15 * pulse);
    }
    // Mode B short-circuit dying chickens emit bright electric cyan strobe!
    if (world.isElectroCoop) {
      for (const dn of world.dyingNpcs) {
        if (count >= kMaxLights) break;
        const fade = Math.max(0, 1 - dn.age / Math.max(0.01, dn.duration));
        const strobe = 0.75 + 0.55 * Math.sin(dn.age * 45);
        addLight(dn.pos.x, dn.pos.y, 175, 52, 0.32 * fade * strobe * 1.4, 1.45 * fade * strobe * 1.4, 2.45 * fade * strobe * 1.4);
      }
    }
    for (const proj of world.projectiles) {
      if (count >= kMaxLights) break;
      if (proj.isWaterBolt) {
        addLight(proj.pos.x, proj.pos.y, 200, 52, 0.25 * 1.3, 1.35 * 1.3, 2.15 * 1.3);
      } else if (proj.isBounceShot || proj.bouncesLeft > 0) {
        addLight(proj.pos.x, proj.pos.y, 210, 54, 0.35 * 1.35, 1.65 * 1.35, 2.35 * 1.35);
      } else {
        addLight(proj.pos.x, proj.pos.y, 225, 58, 1.85 * 1.4, 0.68 * 1.4, 0.14 * 1.4);
      }
    }
    return count;
  }

  private evalEntityDynLightCpu(x: number, y: number, lightCount: number): { r: number; g: number; b: number; dx: number; dy: number } {
    let r = 0, g = 0, b = 0, ax = 0, ay = 0;
    for (let i = 0; i < lightCount; ++i) {
      const o = i * 4;
      const lx = this.lightPosRadBuf[o + 0];
      const ly = this.lightPosRadBuf[o + 1];
      const maxR = this.lightPosRadBuf[o + 2];
      const attR = this.lightPosRadBuf[o + 3];
      const vx = lx - x;
      const vy = ly - y;
      const dSq = vx * vx + vy * vy;
      if (dSq >= maxR * maxR) continue;
      const dist = Math.sqrt(dSq);
      const t = Math.max(0, Math.min(1, (maxR - dist) / Math.max(1, maxR * 0.74)));
      const fade = t * t * (3 - 2 * t);
      const att = (1 / (1 + dSq / Math.max(1, attR * attR))) * fade;
      r += this.lightColBuf[o + 0] * att;
      g += this.lightColBuf[o + 1] * att;
      b += this.lightColBuf[o + 2] * att;
      const inv = 1 / Math.max(0.001, dist);
      ax += vx * inv * att;
      ay += vy * inv * att;
    }
    const al = Math.hypot(ax, ay);
    return {
      r, g, b,
      dx: al > 0.001 ? ax / al : -0.780869,
      dy: al > 0.001 ? ay / al : -0.624695,
    };
  }

  renderFrame(
    world: ArenaWorld,
    events: readonly VisualEvent[],
    cursorWorld: Vec2,
    dt: number,
    paused: boolean
  ): void {
    const gl = this.gl;
    if (world.gameMode !== this.currentGameMode) {
      this.resetTerrain(world.gameMode);
    }
    const simDt = paused ? 0 : Math.max(0.001, Math.min(dt, 0.033));
    if (!paused) {
      this.simTime += simDt;
      ++this.frameIndex;
    }

    // 1. Pack up to 16 combat emitters (always prioritize EV_WATER_EVAPORATE, RainFall & big blasts first!)
    let emitCount = 0;
    const sortedEvents: VisualEvent[] = [];
    for (const ev of events) {
      if (ev.kind === VisualEventKind.WaterEvaporate || ev.kind === VisualEventKind.RainFall || ev.kind === VisualEventKind.ShortCircuitBlast) {
        sortedEvents.push(ev);
      }
    }
    for (const ev of events) {
      if (
        ev.kind !== VisualEventKind.WaterEvaporate &&
        ev.kind !== VisualEventKind.RainFall &&
        ev.kind !== VisualEventKind.ShortCircuitBlast &&
        ev.kind !== VisualEventKind.Footstep
      ) {
        sortedEvents.push(ev);
      }
    }
    for (const ev of events) {
      if (ev.kind === VisualEventKind.Footstep) sortedEvents.push(ev);
    }
    for (let i = 0; i < sortedEvents.length && emitCount < kMaxEmitters; ++i) {
      const e = sortedEvents[i];
      const o = emitCount * 4;
      this.emitPosBuf[o + 0] = e.prevPos.x;
      this.emitPosBuf[o + 1] = e.prevPos.y;
      this.emitPosBuf[o + 2] = e.pos.x;
      this.emitPosBuf[o + 3] = e.pos.y;
      this.emitMetaBuf[o + 0] = e.dir.x;
      this.emitMetaBuf[o + 1] = e.dir.y;
      this.emitMetaBuf[o + 2] = e.radius;
      this.emitMetaBuf[o + 3] = e.strength;
      this.emitKindBuf[emitCount] = e.kind;
      ++emitCount;
    }

    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);

    if (!paused) {
      // 2. Fluid Velocity pass (240x135)
      {
        const srcVel = this.velRT[this.velParity];
        const dstVel = this.velRT[1 - this.velParity];
        gl.bindFramebuffer(gl.FRAMEBUFFER, dstVel.fbo);
        gl.viewport(0, 0, kFluidW, kFluidH);
        gl.useProgram(this.progFluidVel);
        this.bindTex(0, srcVel.tex, this.progFluidVel, "uVelTex");
        this.bindTex(1, this.sandRT[this.sandParity].tex, this.progFluidVel, "uSandTex");
        gl.uniform1f(this.loc(this.progFluidVel, "uDt"), simDt);
        gl.uniform1f(this.loc(this.progFluidVel, "uTime"), this.simTime);
        gl.uniform1ui(this.loc(this.progFluidVel, "uFrame"), this.frameIndex);
        gl.uniform1i(this.loc(this.progFluidVel, "uGameMode"), world.gameMode);
        gl.uniform1i(this.loc(this.progFluidVel, "uEmitterCount"), emitCount);
        if (emitCount > 0) {
          gl.uniform4fv(this.loc(this.progFluidVel, "uEmitPos[0]"), this.emitPosBuf);
          gl.uniform4fv(this.loc(this.progFluidVel, "uEmitMeta[0]"), this.emitMetaBuf);
          gl.uniform1iv(this.loc(this.progFluidVel, "uEmitKind[0]"), this.emitKindBuf);
        }
        this.drawQuad();
        this.velParity = 1 - this.velParity;
      }

      // 3. Fluid Dye pass (240x135)
      {
        const srcDye = this.dyeRT[this.dyeParity];
        const dstDye = this.dyeRT[1 - this.dyeParity];
        gl.bindFramebuffer(gl.FRAMEBUFFER, dstDye.fbo);
        gl.viewport(0, 0, kFluidW, kFluidH);
        gl.useProgram(this.progFluidDye);
        this.bindTex(0, this.velRT[this.velParity].tex, this.progFluidDye, "uVelTex");
        this.bindTex(1, srcDye.tex, this.progFluidDye, "uDyeTex");
        this.bindTex(2, this.sandRT[this.sandParity].tex, this.progFluidDye, "uSandTex");
        gl.uniform1f(this.loc(this.progFluidDye, "uDt"), simDt);
        gl.uniform1f(this.loc(this.progFluidDye, "uTime"), this.simTime);
        gl.uniform1i(this.loc(this.progFluidDye, "uGameMode"), world.gameMode);
        gl.uniform1i(this.loc(this.progFluidDye, "uEmitterCount"), emitCount);
        if (emitCount > 0) {
          gl.uniform4fv(this.loc(this.progFluidDye, "uEmitPos[0]"), this.emitPosBuf);
          gl.uniform4fv(this.loc(this.progFluidDye, "uEmitMeta[0]"), this.emitMetaBuf);
          gl.uniform1iv(this.loc(this.progFluidDye, "uEmitKind[0]"), this.emitKindBuf);
        }
        this.drawQuad();
        this.dyeParity = 1 - this.dyeParity;
      }

      // 4. Pixel-Sand CA pass (640x360)
      {
        const srcSand = this.sandRT[this.sandParity];
        const dstSand = this.sandRT[1 - this.sandParity];
        gl.bindFramebuffer(gl.FRAMEBUFFER, dstSand.fbo);
        gl.viewport(0, 0, kSandW, kSandH);
        gl.useProgram(this.progSandCa);
        this.bindTex(0, srcSand.tex, this.progSandCa, "uSandTex");
        this.bindTex(1, this.groundBaseRT.tex, this.progSandCa, "uGroundBaseTex");
        this.bindTex(2, this.velRT[this.velParity].tex, this.progSandCa, "uVelTex");
        gl.uniform2i(this.loc(this.progSandCa, "uSandDim"), kSandW, kSandH);
        gl.uniform1f(this.loc(this.progSandCa, "uDt"), simDt);
        gl.uniform1f(this.loc(this.progSandCa, "uTime"), this.simTime);
        gl.uniform1ui(this.loc(this.progSandCa, "uFrame"), this.frameIndex);
        gl.uniform1i(this.loc(this.progSandCa, "uGameMode"), world.gameMode);
        gl.uniform1i(this.loc(this.progSandCa, "uEmitterCount"), emitCount);
        if (emitCount > 0) {
          gl.uniform4fv(this.loc(this.progSandCa, "uEmitPos[0]"), this.emitPosBuf);
          gl.uniform4fv(this.loc(this.progSandCa, "uEmitMeta[0]"), this.emitMetaBuf);
          gl.uniform1iv(this.loc(this.progSandCa, "uEmitKind[0]"), this.emitKindBuf);
        }
        this.drawQuad();
        this.sandParity = 1 - this.sandParity;
      }

      // 5. Update 2.5D Particles
      this.spawnParticlesFromEvents(sortedEvents, simDt, world.gameMode);
    }

    const aliveParticles = this.stepAndUploadParticles(paused ? 0 : simDt);

    // 6. Pack Lights, Ground Shadows, & Back-to-Front Sorted Entities on CPU
    const p = world.player;
    const lightCount = this.packDynamicLights(world);
    this.drawEntities.length = 0;

    let heroEntity: DrawableEntity | null = null;
    let shadowCharCount = 0;
    if (world.isAlive) {
      let heroFlags = 0;
      if (p.castAnimTimer > 0) {
        heroFlags |= 1;
        heroFlags |= (p.castSkill & 3) << 2;
        const prog = Math.max(0, Math.min(15, Math.floor((1 - p.castAnimTimer / Math.max(0.05, p.castDuration)) * 15)));
        heroFlags |= (prog & 15) << 4;
      }
      if (p.invulnTimer > 0.22) heroFlags |= 2;
      if (p.bossReviveBlink && p.invulnTimer > 0.01) heroFlags |= 512;
      const dx = p.pos.x - p.prevPos.x;
      const dy = p.pos.y - p.prevPos.y;
      if (p.hasMoveTarget || dx * dx + dy * dy > 0.04) heroFlags |= 256;

      heroEntity = {
        x: p.pos.x, y: p.pos.y, fx: p.facing.x, fy: p.facing.y,
        radius: p.radius, animPhase: p.animPhase, kind: 0, flags: heroFlags, tie: 0,
      };
      this.drawEntities.push(heroEntity);

      this.charPosBuf[0] = p.pos.x;
      this.charPosBuf[1] = p.pos.y;
      this.charPosBuf[2] = p.facing.x;
      this.charPosBuf[3] = p.facing.y;
      this.charMetaBuf[0] = p.radius;
      this.charMetaBuf[1] = p.animPhase;
      this.charMetaBuf[2] = 0;
      this.charMetaBuf[3] = heroFlags;
      shadowCharCount = 1;
    }

    let tieIdx = 1;
    for (const npc of world.npcs) {
      const isTankBit = npc.archetype === NpcArchetype.Tank ? 524288 : 0;
      const hpBits = (npc.hp & 3) << 10;
      const roleBits = (npc.role & 3) << 12;
      const hfQ = Math.max(0, Math.min(15, Math.round((npc.hitFlash / 0.24) * 15)));
      const hfBits = (hfQ & 15) << 14;
      const flg = (npc.id % 3) | (((npc.id * 37) & 63) << 2) | (npc.inWater ? 256 : 0) | hpBits | roleBits | hfBits | isTankBit;
      this.drawEntities.push({
        x: npc.pos.x, y: npc.pos.y, fx: npc.facing.x, fy: npc.facing.y,
        radius: npc.radius, animPhase: npc.animPhase, kind: 1, flags: flg, tie: tieIdx++,
      });
      if (shadowCharCount < kMaxShadowChars) {
        const o = shadowCharCount * 4;
        this.charPosBuf[o + 0] = npc.pos.x;
        this.charPosBuf[o + 1] = npc.pos.y;
        this.charPosBuf[o + 2] = npc.facing.x;
        this.charPosBuf[o + 3] = npc.facing.y;
        this.charMetaBuf[o + 0] = npc.radius;
        this.charMetaBuf[o + 1] = npc.animPhase;
        this.charMetaBuf[o + 2] = 1;
        this.charMetaBuf[o + 3] = flg;
        ++shadowCharCount;
      }
    }
    for (const dn of world.dyingNpcs) {
      const deathByte = Math.max(0, Math.min(255, Math.round((dn.age / Math.max(0.01, dn.duration)) * 255)));
      const isTankBit = dn.isTank ? 524288 : 0;
      const flg = (dn.id % 3) | (((dn.id * 37) & 63) << 2) | 512 | (deathByte << 10) | (dn.hitStopTimer > 0 ? 262144 : 0) | isTankBit;
      this.drawEntities.push({
        x: dn.pos.x, y: dn.pos.y, fx: dn.facing.x, fy: dn.facing.y,
        radius: dn.radius, animPhase: dn.animPhase, kind: 1, flags: flg, tie: tieIdx++,
      });
    }
    // Add floating floor pickup orbs (kind = 8) & their ground contact shadows!
    for (const pk of world.floorPickups) {
      const meta = findPickupMeta(pk.kind);
      const grp = meta ? meta.group : PickupGroup.Treasure;
      const flags = (grp & 3) | ((pk.kind & 15) << 2);
      const orbRad = pk.kind === PickupKind.GoldCoins ? 8.5 : 13.5;
      const seed = (pk.id * 1.37) % 62.8318;
      this.drawEntities.push({
        x: pk.pos.x, y: pk.pos.y, fx: pk.maxLife, fy: seed,
        radius: orbRad, animPhase: pk.age, kind: 8, flags, tie: tieIdx++,
      });
      if (shadowCharCount < kMaxShadowChars) {
        const o = shadowCharCount * 4;
        this.charPosBuf[o + 0] = pk.pos.x;
        this.charPosBuf[o + 1] = pk.pos.y;
        this.charPosBuf[o + 2] = 1;
        this.charPosBuf[o + 3] = 0;
        this.charMetaBuf[o + 0] = orbRad;
        this.charMetaBuf[o + 1] = pk.age;
        this.charMetaBuf[o + 2] = 8;
        this.charMetaBuf[o + 3] = flags;
        ++shadowCharCount;
      }
    }
    if (world.heartPickup.active) {
      this.drawEntities.push({
        x: world.heartPickup.pos.x, y: world.heartPickup.pos.y, fx: 1, fy: 0,
        radius: world.heartPickup.radius, animPhase: 0, kind: 5, flags: 0, tie: 500,
      });
    }
    if (world.isBossActive) {
      const b = world.boss;
      const hitBits = Math.max(0, Math.min(63, Math.round(b.hitFlash * 63)));
      const deathP = b.state === BossAttackState.Dying ? Math.max(0, Math.min(1, 1 - b.stateTimer / 0.95)) : 0;
      const deathBits = Math.max(0, Math.min(255, Math.round(deathP * 255)));
      const bFlags =
        (b.kind & 3) |
        ((b.state & 7) << 2) |
        (b.phase2 ? 32 : 0) |
        (b.executeReady ? 64 : 0) |
        (hitBits << 7) |
        (deathBits << 13);
      this.drawEntities.push({
        x: b.pos.x, y: b.pos.y, fx: b.facing.x, fy: b.facing.y,
        radius: b.radius, animPhase: b.animPhase, kind: 10, flags: bFlags, tie: 550,
      });
      if (shadowCharCount < kMaxShadowChars) {
        const o = shadowCharCount * 4;
        this.charPosBuf[o + 0] = b.pos.x;
        this.charPosBuf[o + 1] = b.pos.y;
        this.charPosBuf[o + 2] = b.facing.x;
        this.charPosBuf[o + 3] = b.facing.y;
        this.charMetaBuf[o + 0] = b.radius;
        this.charMetaBuf[o + 1] = b.animPhase;
        this.charMetaBuf[o + 2] = 10;
        this.charMetaBuf[o + 3] = bFlags;
        ++shadowCharCount;
      }
    }
    for (let bi = 0; bi < kBrazierPos.length; ++bi) {
      const bp = kBrazierPos[bi];
      this.drawEntities.push({
        x: bp.x, y: bp.y, fx: 1, fy: 0,
        radius: 12, animPhase: 0, kind: 6, flags: bi, tie: 600 + bi,
      });
    }
    this.drawEntities.sort((a, b) => (a.y !== b.y ? a.y - b.y : a.tie - b.tie));

    const shake = world.screenShake;
    const kick = world.cameraKick;
    const shakeX = kick.x + (shake > 0.005 ? Math.sin(this.simTime * 57.3) * shake * 5.2 : 0);
    const shakeY = kick.y + (shake > 0.005 ? Math.cos(this.simTime * 68.1) * shake * 5.2 : 0);
    const shakeUvX = shakeX / kArenaW;
    const shakeUvY = shakeY / kArenaH;

    const flashGhostAlpha = Math.min(1, p.flashGhostTimer / 0.42);
    const lolFlashAlpha = Math.min(1, p.lolFlashTimer / 0.46);

    // 7a. Terrain + Voxels + Smoke + Decals -> hdrRT (writes gl_FragDepth for voxel occlusion!)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.hdrRT.fbo);
    gl.viewport(0, 0, this.simW, this.simH);
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.ALWAYS);
    gl.depthMask(true);
    {
      const pr = this.progTerrainComposite;
      gl.useProgram(pr);
      this.bindTex(0, this.sandRT[this.sandParity].tex, pr, "uSandTex");
      this.bindTex(1, this.lightRT.tex, pr, "uLightTex");
      this.bindTex(2, this.velRT[this.velParity].tex, pr, "uVelTex");
      this.bindTex(3, this.dyeRT[this.dyeParity].tex, pr, "uDyeTex");
      this.bindTex(4, this.groundBaseRT.tex, pr, "uGroundBaseTex");

      gl.uniform2i(this.loc(pr, "uSandDim"), kSandW, kSandH);
      gl.uniform1f(this.loc(pr, "uTime"), this.simTime);
      gl.uniform1f(this.loc(pr, "uHdrEncodeScale"), this.hdrEncodeScale);
      gl.uniform1i(this.loc(pr, "uGameMode"), world.gameMode);
      gl.uniform2f(this.loc(pr, "uShakeUv"), shakeUvX, shakeUvY);
      gl.uniform2f(this.loc(pr, "uCursorPos"), cursorWorld.x, cursorWorld.y);

      gl.uniform2f(this.loc(pr, "uMoveMarkerPos"), p.moveMarkerPos.x, p.moveMarkerPos.y);
      gl.uniform1f(this.loc(pr, "uMoveMarkerAlpha"), Math.min(1, p.moveMarkerTimer / 0.35));

      gl.uniform2f(this.loc(pr, "uFlashGhostPos"), p.flashGhostPos.x, p.flashGhostPos.y);
      gl.uniform1f(this.loc(pr, "uFlashGhostAlpha"), flashGhostAlpha);

      gl.uniform2f(this.loc(pr, "uLolFlashOriginPos"), p.lolFlashOriginPos.x, p.lolFlashOriginPos.y);
      gl.uniform2f(this.loc(pr, "uLolFlashDestPos"), p.lolFlashDestPos.x, p.lolFlashDestPos.y);
      gl.uniform1f(this.loc(pr, "uLolFlashAlpha"), lolFlashAlpha);

      gl.uniform2f(this.loc(pr, "uChaosRingPos"), p.chaosRingPos.x, p.chaosRingPos.y);
      gl.uniform1f(this.loc(pr, "uChaosRingAlpha"), Math.min(1, p.chaosRingTimer / 0.58));
      gl.uniform1f(this.loc(pr, "uChaosBlastRadius"), world.config.rBlastRadius);

      gl.uniform2f(this.loc(pr, "uRevivePos"), p.revivePos.x, p.revivePos.y);
      gl.uniform1f(this.loc(pr, "uReviveAlpha"), Math.min(1, p.reviveAnimTimer / 1.15));

      gl.uniform2f(this.loc(pr, "uHeartGrabPos"), p.heartGrabPos.x, p.heartGrabPos.y);
      gl.uniform1f(this.loc(pr, "uHeartGrabAlpha"), Math.min(1, p.heartGrabAnimTimer / 1.45));

      const heart = world.heartPickup;
      gl.uniform1i(this.loc(pr, "uHasHeart"), heart.active ? 1 : 0);
      gl.uniform2f(this.loc(pr, "uHeartPos"), heart.pos.x, heart.pos.y);
      gl.uniform1f(this.loc(pr, "uHeartRadius"), heart.radius);

      const boss = world.boss;
      const castigoBeamAlpha = boss.active && boss.castigoBeamTimer > 0.01 ? Math.min(1, boss.castigoBeamTimer / 0.95) : 0;
      gl.uniform1i(this.loc(pr, "uBossActive"), boss.active ? 1 : 0);
      gl.uniform2f(this.loc(pr, "uBossPos"), boss.pos.x, boss.pos.y);
      gl.uniform2f(this.loc(pr, "uPlayerPos"), p.pos.x, p.pos.y);
      gl.uniform1f(this.loc(pr, "uBossExecuteReady"), boss.active && boss.executeReady ? 1 : 0);
      gl.uniform1f(this.loc(pr, "uCastigoRange"), world.config.castigoRange);
      gl.uniform1f(this.loc(pr, "uCastigoDenyAlpha"), boss.active ? Math.min(1, boss.castigoDenyFlash / 0.65) : 0);
      gl.uniform2f(this.loc(pr, "uCastigoBeamPos"), boss.castigoBeamPos.x, boss.castigoBeamPos.y);
      gl.uniform1f(this.loc(pr, "uCastigoBeamAlpha"), castigoBeamAlpha);

      let hazCount = 0;
      for (const hz of world.bossHazards) {
        if (hazCount >= kMaxBossHazards) break;
        const o = hazCount * 4;
        this.bossHazPosDirBuf[o + 0] = hz.pos.x;
        this.bossHazPosDirBuf[o + 1] = hz.pos.y;
        this.bossHazPosDirBuf[o + 2] = hz.dir.x;
        this.bossHazPosDirBuf[o + 3] = hz.dir.y;
        const prog =
          hz.age < hz.telegraphDuration
            ? hz.age / Math.max(0.01, hz.telegraphDuration)
            : 1 + (hz.age - hz.telegraphDuration) / Math.max(0.01, hz.activeDuration);
        this.bossHazMetaBuf[o + 0] = hz.radius;
        this.bossHazMetaBuf[o + 1] = prog;
        this.bossHazMetaBuf[o + 2] = (hz.kind & 7) | (hz.isElectro ? 8 : 0);
        this.bossHazMetaBuf[o + 3] = hz.length;
        ++hazCount;
      }
      gl.uniform1i(this.loc(pr, "uBossHazCount"), hazCount);
      if (hazCount > 0) {
        gl.uniform4fv(this.loc(pr, "uBossHazPosDir[0]"), this.bossHazPosDirBuf);
        gl.uniform4fv(this.loc(pr, "uBossHazMeta[0]"), this.bossHazMetaBuf);
      }

      gl.uniform1i(this.loc(pr, "uLightCount"), lightCount);
      if (lightCount > 0) {
        gl.uniform4fv(this.loc(pr, "uLightPosRad[0]"), this.lightPosRadBuf);
        gl.uniform4fv(this.loc(pr, "uLightCol[0]"), this.lightColBuf);
      }
      gl.uniform1i(this.loc(pr, "uCharCount"), shadowCharCount);
      if (shadowCharCount > 0) {
        gl.uniform4fv(this.loc(pr, "uCharPos[0]"), this.charPosBuf);
        gl.uniform4fv(this.loc(pr, "uCharMeta[0]"), this.charMetaBuf);
      }
      this.drawQuad();
    }

    // 7b. Hardware-Rasterized Upright 2.5D Entities (depth-tested against voxels, back-to-front sorted!)
    {
      const pr = this.progEntity;
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(false);
      gl.disable(gl.BLEND);
      gl.useProgram(pr);
      this.bindTex(0, this.spriteAlbedoTex, pr, "uSpriteAlbedo");
      this.bindTex(1, this.spriteNormalTex, pr, "uSpriteNormal");
      this.bindTex(2, this.lightRT.tex, pr, "uLightTex");
      this.bindTex(3, this.velRT[this.velParity].tex, pr, "uVelTex");
      gl.uniform2f(this.loc(pr, "uSimDim"), this.simW, this.simH);
      gl.uniform1f(this.loc(pr, "uTime"), this.simTime);
      gl.uniform1f(this.loc(pr, "uHdrEncodeScale"), this.hdrEncodeScale);
      gl.uniform2f(this.loc(pr, "uShakeUv"), shakeUvX, shakeUvY);
      gl.uniform1f(this.loc(pr, "uFlashPoseAlpha"), Math.max(flashGhostAlpha, lolFlashAlpha));
      gl.uniform1f(this.loc(pr, "uSlowActive"), world.activeBuffs.slowMinionsTimer > 0.01 ? 1.0 : 0.0);
      gl.uniform1i(this.loc(pr, "uGameMode"), world.gameMode);

      let curAtlas = 0; // 0 = standard, 1 = chicken, 2 = boss
      gl.uniform1f(this.loc(pr, "uAtlasHeight"), kAtlasH);
      const heroBossBlinkOff = p.bossReviveBlink && p.invulnTimer > 0.01 && Math.sin(this.simTime * 42) < 0;

      gl.bindVertexArray(this.quadVao);
      for (let i = 0; i < this.drawEntities.length; ++i) {
        const e = this.drawEntities[i];
        const wantAtlas = e.kind === 10 ? 2 : world.isElectroCoop && e.kind === 1 ? 1 : 0;
        if (wantAtlas !== curAtlas) {
          curAtlas = wantAtlas;
          if (wantAtlas === 2) {
            this.bindTex(0, this.bossAlbedoTex, pr, "uSpriteAlbedo");
            this.bindTex(1, this.bossNormalTex, pr, "uSpriteNormal");
            gl.uniform1f(this.loc(pr, "uAtlasHeight"), kBossAtlasH);
          } else if (wantAtlas === 1) {
            this.bindTex(0, this.chickenAlbedoTex, pr, "uSpriteAlbedo");
            this.bindTex(1, this.chickenNormalTex, pr, "uSpriteNormal");
            gl.uniform1f(this.loc(pr, "uAtlasHeight"), kChickenAtlasH);
          } else {
            this.bindTex(0, this.spriteAlbedoTex, pr, "uSpriteAlbedo");
            this.bindTex(1, this.spriteNormalTex, pr, "uSpriteNormal");
            gl.uniform1f(this.loc(pr, "uAtlasHeight"), kAtlasH);
          }
        }
        const blinkBlend = e.kind === 0 && heroBossBlinkOff;
        if (blinkBlend) {
          gl.enable(gl.BLEND);
          gl.blendColor(0, 0, 0, 0.42);
          gl.blendFuncSeparate(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA, gl.ZERO, gl.ONE);
        }
        gl.uniform4f(this.loc(pr, "uEntPosFace"), e.x, e.y, e.fx, e.fy);
        gl.uniform4f(this.loc(pr, "uEntMeta"), e.radius, e.animPhase, e.kind, e.flags);
        if (e.kind === 0 || e.kind === 1 || e.kind === 10) {
          const dl = this.evalEntityDynLightCpu(e.x, e.y, lightCount);
          gl.uniform3f(this.loc(pr, "uEntDynLight"), dl.r, dl.g, dl.b);
          gl.uniform2f(this.loc(pr, "uEntDomDir"), dl.dx, dl.dy);
        } else {
          gl.uniform3f(this.loc(pr, "uEntDynLight"), 0, 0, 0);
          gl.uniform2f(this.loc(pr, "uEntDomDir"), -0.780869, -0.624695);
        }
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        if (blinkBlend) {
          gl.disable(gl.BLEND);
        }
      }
    }

    // 7c. Hardware-Rasterized Additive 2.5D VFX Quads (Orbs Halos & Bursts, Fireballs/Water, Dying blasts, F Flash, Shield, Rain & Arcs)
    gl.disable(gl.DEPTH_TEST);
    {
      const qMuzzleAlpha = Math.min(1, p.qMuzzleTimer / 0.055);
      const qStreakNorm = Math.min(1, world.skillshotStreak / Math.max(1, world.config.skillshotStreakThreshold));
      const qOverdrive = world.isDoubleScoreActive ? 1.0 : 0.0;
      const hasVfx =
        world.projectiles.length > 0 ||
        world.bossProjectiles.length > 0 ||
        world.dyingNpcs.length > 0 ||
        world.floorPickups.length > 0 ||
        world.pickupBursts.length > 0 ||
        world.rainZones.length > 0 ||
        world.lightningArcs.length > 0 ||
        lolFlashAlpha > 0.04 ||
        qMuzzleAlpha > 0.02 ||
        (world.isAlive && ((!p.bossReviveBlink && p.invulnTimer > 0.18) || world.activeBuffs.hasShield));
      if (hasVfx) {
        const pr = this.progVfxQuad;
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.useProgram(pr);
        gl.uniform2f(this.loc(pr, "uShakeUv"), shakeUvX, shakeUvY);
        gl.uniform2f(this.loc(pr, "uQBoost"), qStreakNorm, qOverdrive);
        gl.uniform1f(this.loc(pr, "uTime"), this.simTime);
        gl.uniform1f(this.loc(pr, "uHdrEncodeScale"), this.hdrEncodeScale);
        gl.bindVertexArray(this.quadVao);

        // Floating orb atmospheric halos & tilted orbital rings (uVfxKind = 5)
        for (const pk of world.floorPickups) {
          const meta = findPickupMeta(pk.kind);
          const grp = meta ? meta.group : PickupGroup.Treasure;
          const flags = (grp & 3) | ((pk.kind & 15) << 2);
          const isCoin = pk.kind === PickupKind.GoldCoins;
          const orbRad = isCoin ? 8.5 : 13.5;
          const seed = (pk.id * 1.37) % 62.8318;
          const baseZ = (isCoin ? 11.5 : 17.5) + Math.sin(this.simTime * (isCoin ? 5.2 : 3.6) + seed * 1.37) * (isCoin ? 2.4 : 3.6);
          const remain = Math.max(0, pk.maxLife - pk.age);
          gl.uniform1i(this.loc(pr, "uVfxKind"), 5);
          gl.uniform4f(this.loc(pr, "uVfxPosZRad"), pk.pos.x, pk.pos.y, baseZ, orbRad * 2.6 + 8.0);
          gl.uniform4f(this.loc(pr, "uVfxParam"), orbRad, seed, flags, remain);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }

        // Grabbed orb enemy-death-style kinetic detonations (uVfxKind = 4)
        for (const b of world.pickupBursts) {
          const prog = Math.max(0, Math.min(1, b.age / Math.max(0.01, b.duration)));
          const seedF = (b.id * 37) & 63;
          gl.uniform1i(this.loc(pr, "uVfxKind"), 4);
          gl.uniform4f(this.loc(pr, "uVfxPosZRad"), b.pos.x, b.pos.y, 16.0, 42.0 * b.scale);
          gl.uniform4f(this.loc(pr, "uVfxParam"), prog, b.scale, seedF, b.group);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }

        // Dying enemy blasts (Classic fire OR Mode B electric pop)
        for (const dn of world.dyingNpcs) {
          const deathT = Math.max(0, Math.min(1, dn.age / Math.max(0.01, dn.duration)));
          const seedF = (dn.id * 37) & 63;
          gl.uniform1i(this.loc(pr, "uVfxKind"), 1);
          gl.uniform4f(this.loc(pr, "uVfxPosZRad"), dn.pos.x, dn.pos.y, 16.5, 38.0);
          gl.uniform4f(this.loc(pr, "uVfxParam"), deathT, seedF, world.isElectroCoop ? 1.0 : 0.0, 0);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }

        // Invulnerability dome & Glacial Arcane Shield dome
        if (world.isAlive && !p.bossReviveBlink && p.invulnTimer > 0.18) {
          gl.uniform1i(this.loc(pr, "uVfxKind"), 3);
          gl.uniform4f(this.loc(pr, "uVfxPosZRad"), p.pos.x, p.pos.y, 17.0, 28.0);
          gl.uniform4f(this.loc(pr, "uVfxParam"), p.invulnTimer, 0, 0, 0);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }
        if (world.isAlive && world.activeBuffs.hasShield) {
          gl.uniform1i(this.loc(pr, "uVfxKind"), 3);
          gl.uniform4f(this.loc(pr, "uVfxPosZRad"), p.pos.x, p.pos.y, 17.0, 28.0);
          gl.uniform4f(this.loc(pr, "uVfxParam"), world.activeBuffs.shieldTimer, 1.0, 0, 0);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }

        if (lolFlashAlpha > 0.04) {
          gl.uniform1i(this.loc(pr, "uVfxKind"), 2);
          gl.uniform4f(this.loc(pr, "uVfxPosZRad"), p.lolFlashOriginPos.x, p.lolFlashOriginPos.y, 16.0, 46.0);
          gl.uniform4f(this.loc(pr, "uVfxParam"), lolFlashAlpha, 0, 0, 0);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

          gl.uniform4f(this.loc(pr, "uVfxPosZRad"), p.lolFlashDestPos.x, p.lolFlashDestPos.y, 16.0, 46.0);
          gl.uniform4f(this.loc(pr, "uVfxParam"), lolFlashAlpha, 1, 0, 0);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }

        // Directional 45ms Q Muzzle Flash Starburst (uVfxKind = 9)
        if (qMuzzleAlpha > 0.02) {
          gl.uniform1i(this.loc(pr, "uVfxKind"), 9);
          gl.uniform4f(this.loc(pr, "uVfxPosZRad"), p.qMuzzlePos.x, p.qMuzzlePos.y, 16.5, 36.0);
          gl.uniform4f(this.loc(pr, "uVfxParam"), p.qMuzzleDir.x, p.qMuzzleDir.y, qMuzzleAlpha, world.isElectroCoop ? 1.0 : 0.0);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }

        // Q Projectiles (Fireball / Mode B Aqua Water Bolt / Electric Cyan Bounce Q)
        for (const proj of world.projectiles) {
          const spd = Math.hypot(proj.vel.x, proj.vel.y) || 1;
          const style = proj.isWaterBolt ? 1 : (proj.isBounceShot || proj.bouncesLeft > 0 ? 2 : 0);
          gl.uniform1i(this.loc(pr, "uVfxKind"), 0);
          gl.uniform4f(this.loc(pr, "uVfxPosZRad"), proj.pos.x, proj.pos.y, 15.0, proj.radius * 5.8);
          gl.uniform4f(this.loc(pr, "uVfxParam"), proj.vel.x / spd, proj.vel.y / spd, proj.radius, style);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }

        // Boss Nidalee-Q Style Long Thin Skillshots (Solar Javelins & Electric Needles, uVfxKind = 8)
        for (const bp of world.bossProjectiles) {
          const spd = Math.hypot(bp.vel.x, bp.vel.y) || 1;
          gl.uniform1i(this.loc(pr, "uVfxKind"), 8);
          gl.uniform4f(this.loc(pr, "uVfxPosZRad"), bp.pos.x, bp.pos.y, 15.0, 44.0);
          gl.uniform4f(this.loc(pr, "uVfxParam"), bp.vel.x / spd, bp.vel.y / spd, bp.radius, bp.style);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }

        // Mode B Torrential Rainstorm Curtain (uVfxKind = 6)
        for (const rz of world.rainZones) {
          const phase = Math.max(0, Math.min(1, rz.age / Math.max(0.01, rz.duration)));
          gl.uniform1i(this.loc(pr, "uVfxKind"), 6);
          gl.uniform4f(this.loc(pr, "uVfxPosZRad"), rz.pos.x, rz.pos.y, 0.0, rz.radius);
          gl.uniform4f(this.loc(pr, "uVfxParam"), phase, (rz.id * 17) & 63, 0, 0);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }

        // Mode B Razor-Sharp Chain Lightning Arcs (uVfxKind = 7)
        for (const arc of world.lightningArcs) {
          const prog = Math.max(0, Math.min(1, arc.age / Math.max(0.01, arc.duration)));
          gl.uniform1i(this.loc(pr, "uVfxKind"), 7);
          gl.uniform4f(this.loc(pr, "uVfxPosZRad"), arc.startPos.x, arc.startPos.y, 16.0, 1.0);
          gl.uniform4f(this.loc(pr, "uVfxParam"), arc.endPos.x, arc.endPos.y, prog, arc.seed);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }

        gl.disable(gl.BLEND);
      }
    }

    // 8. 2.5D Voxel Particles directly into hdrRT
    if (aliveParticles > 0) {
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(this.progParticle);
      gl.uniform2f(this.loc(this.progParticle, "uSimDim"), this.simW, this.simH);
      gl.uniform2f(this.loc(this.progParticle, "uShakeUv"), shakeUvX, shakeUvY);
      gl.uniform1f(this.loc(this.progParticle, "uHdrEncodeScale"), this.hdrEncodeScale);
      gl.bindVertexArray(this.partVao);
      gl.drawArrays(gl.POINTS, 0, aliveParticles);
      gl.disable(gl.BLEND);
    }

    // 8b. Hero Combat Readability Recovery (keeps Hero crisp even inside explosions; respects Boss Blink!)
    if (heroEntity && !(p.bossReviveBlink && p.invulnTimer > 0.01 && Math.sin(this.simTime * 42) < 0)) {
      const pr = this.progEntity;
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(false);
      gl.enable(gl.BLEND);
      gl.blendColor(0, 0, 0, 0.68);
      gl.blendFuncSeparate(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA, gl.ZERO, gl.ONE);
      gl.useProgram(pr);
      this.bindTex(0, this.spriteAlbedoTex, pr, "uSpriteAlbedo");
      this.bindTex(1, this.spriteNormalTex, pr, "uSpriteNormal");
      this.bindTex(2, this.lightRT.tex, pr, "uLightTex");
      this.bindTex(3, this.velRT[this.velParity].tex, pr, "uVelTex");
      gl.uniform1f(this.loc(pr, "uAtlasHeight"), kAtlasH);
      gl.uniform1i(this.loc(pr, "uGameMode"), world.gameMode);
      gl.uniform4f(this.loc(pr, "uEntPosFace"), heroEntity.x, heroEntity.y, heroEntity.fx, heroEntity.fy);
      gl.uniform4f(this.loc(pr, "uEntMeta"), heroEntity.radius, heroEntity.animPhase, 0, heroEntity.flags);
      const dl = this.evalEntityDynLightCpu(heroEntity.x, heroEntity.y, lightCount);
      gl.uniform3f(this.loc(pr, "uEntDynLight"), dl.r, dl.g, dl.b);
      gl.uniform2f(this.loc(pr, "uEntDomDir"), dl.dx, dl.dy);
      gl.bindVertexArray(this.quadVao);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.disable(gl.BLEND);
      gl.disable(gl.DEPTH_TEST);
    }

    // 9. Half-Res Emissive-Masked Bloom Horizontal Pass
    {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomRT.fbo);
      gl.viewport(0, 0, this.bloomRT.width, this.bloomRT.height);
      gl.useProgram(this.progBloomH);
      this.bindTex(0, this.hdrRT.tex, this.progBloomH, "uHdrTex");
      gl.uniform2f(this.loc(this.progBloomH, "uBloomInvDim"), 1 / this.bloomRT.width, 1 / this.bloomRT.height);
      gl.uniform1f(this.loc(this.progBloomH, "uHdrDecodeScale"), this.hdrDecodeScale);
      this.drawQuad();
    }

    // 10. Vertical Bloom + Dynamic Burst Compression + Hue-Preserving ACES -> Screen!
    {
      const burstLoad = Math.max(
        Math.min(1, p.chaosRingTimer / 0.58),
        Math.min(1, p.reviveAnimTimer / 1.15),
        Math.min(1, p.heartGrabAnimTimer / 1.45) * 0.7,
        world.isBossActive ? Math.min(1, world.boss.castigoBeamTimer / 0.95) : 0
      );
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, this.simW, this.simH);
      gl.useProgram(this.progTonemap);
      this.bindTex(0, this.hdrRT.tex, this.progTonemap, "uHdrTex");
      this.bindTex(1, this.bloomRT.tex, this.progTonemap, "uBloomTex");
      gl.uniform2f(this.loc(this.progTonemap, "uBloomInvDim"), 1 / this.bloomRT.width, 1 / this.bloomRT.height);
      gl.uniform1f(this.loc(this.progTonemap, "uHdrDecodeScale"), this.hdrDecodeScale);
      gl.uniform1f(this.loc(this.progTonemap, "uBloomIntensity"), 0.54);
      gl.uniform1f(this.loc(this.progTonemap, "uBurstLoad"), burstLoad);
      this.drawQuad();
    }
  }
}
