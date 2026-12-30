import { QualityPreset } from "../core/settings";
import { ArenaWorld } from "../game/world";
import { Vec2, VisualEvent, VisualEventKind } from "../game/types";
import {
  BLOOM_H_FS,
  COMPOSITE_FS,
  FLUID_DYE_FS,
  FLUID_VEL_FS,
  LIGHTMAP_BAKE_FS,
  PARTICLE_FS,
  PARTICLE_VS,
  QUAD_VS,
  SAND_CA_FS,
  SPRITE_BAKE_FS,
  SPRITE_OUTLINE_FS,
  TERRAIN_INIT_FS,
  TONEMAP_FS,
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

const kMaxEmitters = 32;
const kMaxChars = 24;
const kMaxProjs = 24;
const kMaxParticles = 2400;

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
}

function compileShader(gl: WebGL2RenderingContext, type: number, src: string, label: string): WebGLShader {
  const sh = gl.createShader(type);
  if (!sh) throw new Error(`Failed to create shader: ${label}`);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh) || "unknown error";
    gl.deleteShader(sh);
    throw new Error(`WebGL2 shader compile failed (${label}):\n${log}`);
  }
  return sh;
}

function linkProgram(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string, label: string): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc, `${label}.vs`);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc, `${label}.fs`);
  const prog = gl.createProgram();
  if (!prog) throw new Error(`Failed to create program: ${label}`);
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog) || "unknown error";
    gl.deleteProgram(prog);
    throw new Error(`WebGL2 program link failed (${label}):\n${log}`);
  }
  return prog;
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
  filter: number
): RenderTarget {
  const tex = createTexture(gl, width, height, internalFormat, format, type, filter);
  const fbo = gl.createFramebuffer();
  if (!fbo) throw new Error("Failed to create framebuffer");
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  if (status !== gl.FRAMEBUFFER_COMPLETE) {
    gl.deleteFramebuffer(fbo);
    gl.deleteTexture(tex);
    throw new Error(`Incomplete framebuffer status: 0x${status.toString(16)}`);
  }
  return { tex, fbo, width, height };
}

function destroyRT(gl: WebGL2RenderingContext, rt: RenderTarget | null): void {
  if (!rt) return;
  gl.deleteFramebuffer(rt.fbo);
  gl.deleteTexture(rt.tex);
}

function qualityToSize(q: QualityPreset): { w: number; h: number } {
  if (q === 0) return { w: 640, h: 360 };
  if (q === 1) return { w: 960, h: 540 };
  return { w: 1280, h: 720 };
}

export class WebGLEngine {
  private gl: WebGL2RenderingContext;
  private canvas: HTMLCanvasElement;
  private quadVao: WebGLVertexArrayObject;

  private useHalfFloatHdr = false;
  private hdrEncodeScale = 1.0;
  private hdrDecodeScale = 1.0;

  private simW = 1280;
  private simH = 720;
  private viewRect: ViewportRect = { x: 0, y: 0, width: 1280, height: 720 };

  // Programs
  private progTerrainInit: WebGLProgram;
  private progLightmapBake: WebGLProgram;
  private progSpriteBake: WebGLProgram;
  private progSpriteOutline: WebGLProgram;
  private progFluidVel: WebGLProgram;
  private progFluidDye: WebGLProgram;
  private progSandCa: WebGLProgram;
  private progComposite: WebGLProgram;
  private progParticle: WebGLProgram;
  private progBloomH: WebGLProgram;
  private progTonemap: WebGLProgram;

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

  private hdrRT!: RenderTarget;
  private bloomRT!: RenderTarget;

  // Particle GPU buffers
  private partVao: WebGLVertexArrayObject;
  private partBuf: WebGLBuffer;
  private partData = new Float32Array(kMaxParticles * 8); // posZ(3), color(4), size(1)
  private particles: Particle[] = [];
  private nextParticleSlot = 0;
  private ambientAccum = 0;

  // Reusable uniform staging buffers
  private emitPosBuf = new Float32Array(kMaxEmitters * 4);
  private emitMetaBuf = new Float32Array(kMaxEmitters * 4);
  private emitKindBuf = new Int32Array(kMaxEmitters);

  private charPosBuf = new Float32Array(kMaxChars * 4);
  private charMetaBuf = new Float32Array(kMaxChars * 4);
  private projPosBuf = new Float32Array(kMaxProjs * 4);
  private projMetaBuf = new Float32Array(kMaxProjs * 4);

  private frameIndex = 0;
  private simTime = 0;
  private uniformCache = new Map<WebGLProgram, Map<string, WebGLUniformLocation | null>>();

  constructor(canvas: HTMLCanvasElement, initialQuality: QualityPreset = 2) {
    this.canvas = canvas;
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
    this.gl = gl;

    // Auto-detect RGBA16F HDR render target support (guaranteed linearly filterable in core WebGL2)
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

    // Compile all shader programs
    this.progTerrainInit = linkProgram(gl, QUAD_VS, TERRAIN_INIT_FS, "terrain_init");
    this.progLightmapBake = linkProgram(gl, QUAD_VS, LIGHTMAP_BAKE_FS, "lightmap_bake");
    this.progSpriteBake = linkProgram(gl, QUAD_VS, SPRITE_BAKE_FS, "sprite_bake");
    this.progSpriteOutline = linkProgram(gl, QUAD_VS, SPRITE_OUTLINE_FS, "sprite_outline");
    this.progFluidVel = linkProgram(gl, QUAD_VS, FLUID_VEL_FS, "fluid_vel");
    this.progFluidDye = linkProgram(gl, QUAD_VS, FLUID_DYE_FS, "fluid_dye");
    this.progSandCa = linkProgram(gl, QUAD_VS, SAND_CA_FS, "sand_ca");
    this.progComposite = linkProgram(gl, QUAD_VS, COMPOSITE_FS, "composite");
    this.progParticle = linkProgram(gl, PARTICLE_VS, PARTICLE_FS, "particle");
    this.progBloomH = linkProgram(gl, QUAD_VS, BLOOM_H_FS, "bloom_h");
    this.progTonemap = linkProgram(gl, QUAD_VS, TONEMAP_FS, "tonemap");

    // Fixed simulation render targets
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

    // Bake 1024x512 HD-2D sprite atlas & normal map ONCE using WebGL2 MRT!
    this.spriteAlbedoTex = createTexture(gl, kAtlasW, kAtlasH, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
    this.spriteNormalTex = createTexture(gl, kAtlasW, kAtlasH, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
    this.bakeSpritesOnce();
    this.bakeLightmapOnce();

    // Particle VAO/VBO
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
        r: 1, g: 1, b: 1, size: 2,
      });
    }

    this.setQualityPreset(initialQuality);
    this.resetTerrain();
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

  private bakeSpritesOnce(): void {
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

    // Pass 1: Bake each 64px atlas row cleanly with scissor to stay ultra-responsive on all GPUs
    gl.viewport(0, 0, kAtlasW, kAtlasH);
    gl.disable(gl.BLEND);
    gl.enable(gl.SCISSOR_TEST);
    gl.useProgram(this.progSpriteBake);
    for (let row = 0; row < 8; ++row) {
      gl.scissor(0, row * 64, kAtlasW, 64);
      this.drawQuad();
      gl.flush();
    }
    gl.disable(gl.SCISSOR_TEST);

    // Pass 2: Crisp 1-px pixel-art outline via fast 4-neighbor texelFetch -> spriteAlbedoTex
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.spriteAlbedoTex, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, null, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
    gl.useProgram(this.progSpriteOutline);
    this.bindTex(0, rawAlbedoTex, this.progSpriteOutline, "uRawAlbedo");
    this.drawQuad();

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fbo);
    gl.deleteTexture(rawAlbedoTex);
  }

  private bakeLightmapOnce(): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.lightRT.fbo);
    gl.viewport(0, 0, kFluidW, kFluidH);
    gl.disable(gl.BLEND);
    gl.useProgram(this.progLightmapBake);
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
    this.hdrRT = createRT(gl, w, h, iFmt, gl.RGBA, tFmt, gl.LINEAR);
    this.bloomRT = createRT(gl, Math.max(1, w >> 1), Math.max(1, h >> 1), iFmt, gl.RGBA, tFmt, gl.LINEAR);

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

  resetTerrain(): void {
    const gl = this.gl;
    gl.disable(gl.BLEND);
    gl.useProgram(this.progTerrainInit);
    for (const rt of [this.groundBaseRT, this.sandRT[0], this.sandRT[1]]) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, rt.fbo);
      gl.viewport(0, 0, kSandW, kSandH);
      this.drawQuad();
    }
    // Clear fluid velocity to neutral (0.5, 0.5) and dye to 0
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

  // Exact 1:1 inverse of projectArenaToScreenUv (matches VulkanEngine::screenToArena)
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

  // Exact 1:1 forward projection to CSS pixel coordinates inside the full browser window!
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
    r: number, g: number, b: number, size: number
  ): void {
    const p = this.particles[this.nextParticleSlot];
    this.nextParticleSlot = (this.nextParticleSlot + 1) % kMaxParticles;
    p.x = x; p.y = y; p.z = z;
    p.vx = vx; p.vy = vy; p.vz = vz;
    p.gravity = gravity; p.drag = drag;
    p.life = life; p.maxLife = life;
    p.r = r; p.g = g; p.b = b; p.size = size;
  }

  private spawnParticlesFromEvents(events: readonly VisualEvent[], dt: number): void {
    // 1. Ambient waterfall spray mist, 6 brazier sparks, & twilight fireflies
    this.ambientAccum += dt;
    while (this.ambientAccum >= 0.032) {
      this.ambientAccum -= 0.032;
      // Waterfall plunge mist droplet
      const ang = Math.random() * Math.PI * 2;
      const rad = Math.random() * 18;
      this.spawnParticle(
        238 + Math.cos(ang) * rad,
        74 + Math.sin(ang) * rad * 0.65,
        2 + Math.random() * 10,
        (Math.random() - 0.35) * 28,
        8 + Math.random() * 20,
        22 + Math.random() * 28,
        55, 0.94, 0.48 + Math.random() * 0.35,
        0.48, 0.85, 0.95, 2.6 + Math.random() * 1.4
      );
      // Perimeter brazier floating ember spark
      const b = kBrazierPos[Math.floor(Math.random() * kBrazierPos.length)];
      this.spawnParticle(
        b.x + (Math.random() - 0.5) * 9,
        b.y + (Math.random() - 0.5) * 7,
        16 + Math.random() * 6,
        (Math.random() - 0.5) * 14,
        -6 - Math.random() * 14,
        24 + Math.random() * 24,
        -4, 0.97, 0.65 + Math.random() * 0.45,
        2.1, 0.88, 0.16, 2.2
      );
      // Occasional soft twilight firefly drifting in the clearing
      if (Math.random() < 0.38) {
        this.spawnParticle(
          70 + Math.random() * 820,
          60 + Math.random() * 420,
          8 + Math.random() * 26,
          (Math.random() - 0.5) * 16,
          (Math.random() - 0.5) * 14,
          4 + Math.random() * 10,
          -2, 0.985, 1.8 + Math.random() * 1.6,
          0.95, 1.55, 0.62, 2.3
        );
      }
    }

    // 2. Combat event bursts
    for (const ev of events) {
      if (ev.kind === VisualEventKind.FireballTrail) {
        for (let k = 0; k < 2; ++k) {
          this.spawnParticle(
            ev.pos.x + (Math.random() - 0.5) * 8,
            ev.pos.y + (Math.random() - 0.5) * 8,
            12 + Math.random() * 6,
            -ev.dir.x * 45 + (Math.random() - 0.5) * 40,
            -ev.dir.y * 45 + (Math.random() - 0.5) * 40,
            16 + Math.random() * 26,
            68, 0.92, 0.25 + Math.random() * 0.18,
            2.3, 0.95, 0.22, 2.8
          );
        }
      } else if (ev.kind === VisualEventKind.FireballExplode || ev.kind === VisualEventKind.PlayerHit) {
        const count = ev.kind === VisualEventKind.PlayerHit ? 42 : 20;
        const jetBase = Math.random() * Math.PI * 2;
        const numJets = 5;
        for (let k = 0; k < count; ++k) {
          const useJet = Math.random() < 0.72;
          const a = useJet
            ? jetBase + (k % numJets) * ((Math.PI * 2) / numJets) + (Math.random() - 0.5) * 0.50
            : Math.random() * Math.PI * 2;
          const spd = 45 + Math.pow(Math.random(), 0.75) * 165;
          const isHot = Math.random() < 0.48;
          this.spawnParticle(
            ev.pos.x + Math.cos(a) * (2 + Math.random() * 6),
            ev.pos.y + Math.sin(a) * (2 + Math.random() * 6),
            10 + Math.random() * 8,
            Math.cos(a) * spd + ev.dir.x * (75 + Math.random() * 80),
            Math.sin(a) * spd + ev.dir.y * (75 + Math.random() * 80),
            38 + Math.random() * 85,
            210, 0.92,
            0.22 + Math.random() * 0.24,
            isHot ? 2.5 : 1.95,
            isHot ? 1.45 : 0.48,
            isHot ? 0.30 : 0.06,
            2.3 + Math.random() * 1.1
          );
        }
      } else if (ev.kind === VisualEventKind.NpcDeath) {
        // Cohesive fiery detonation: charcoal ash flakes + molten cinders + scorched bronze/crimson shards
        const jetBase = Math.random() * Math.PI * 2;
        const numJets = 5;
        for (let k = 0; k < 28; ++k) {
          const useJet = Math.random() < 0.66;
          const a = useJet
            ? jetBase + (k % numJets) * ((Math.PI * 2) / numJets) + (Math.random() - 0.5) * 0.62
            : Math.random() * Math.PI * 2;
          const spd = 34 + Math.pow(Math.random(), 0.70) * 175;
          const roll = Math.random();
          const isAsh = roll < 0.42;
          const isEmber = !isAsh && roll < 0.76;
          const isBronze = !isAsh && !isEmber && roll < 0.90;
          this.spawnParticle(
            ev.pos.x + Math.cos(a) * (2 + Math.random() * 7),
            ev.pos.y + Math.sin(a) * (2 + Math.random() * 7),
            6 + Math.random() * 14,
            Math.cos(a) * spd + ev.dir.x * (55 + Math.random() * 85),
            Math.sin(a) * spd + ev.dir.y * (55 + Math.random() * 85),
            52 + Math.random() * 105,
            isAsh ? 135 : 235,
            isAsh ? 0.91 : 0.93,
            0.40 + Math.random() * 0.44,
            isAsh ? 0.36 : isEmber ? 2.15 : isBronze ? 0.92 : 1.35,
            isAsh ? 0.33 : isEmber ? 0.68 : isBronze ? 0.62 : 0.14,
            isAsh ? 0.31 : isEmber ? 0.10 : isBronze ? 0.28 : 0.14,
            isAsh ? 3.3 : 2.3 + Math.random() * 1.2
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
      }
    }
  }

  private stepAndUploadParticles(dt: number): number {
    let aliveCount = 0;
    const dampBase = Math.max(0.001, dt * 60);
    for (let i = 0; i < kMaxParticles; ++i) {
      const p = this.particles[i];
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) continue;

      const d = Math.pow(p.drag, dampBase);
      p.vx *= d;
      p.vy *= d;
      p.vz -= p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.z < 0.5) {
        p.z = 0.5;
        p.vz = Math.abs(p.vz) * 0.35;
        p.vx *= 0.72;
        p.vy *= 0.72;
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

  renderFrame(
    world: ArenaWorld,
    events: readonly VisualEvent[],
    cursorWorld: Vec2,
    dt: number,
    paused: boolean
  ): void {
    const gl = this.gl;
    const simDt = paused ? 0 : Math.max(0.001, Math.min(dt, 0.033));
    if (!paused) {
      this.simTime += simDt;
      ++this.frameIndex;
    }

    // 1. Pack up to 32 combat emitters (always prioritize EV_WATER_EVAPORATE so R never drops evaporation!)
    let emitCount = 0;
    const sortedEvents: VisualEvent[] = [];
    for (const ev of events) {
      if (ev.kind === VisualEventKind.WaterEvaporate) sortedEvents.push(ev);
    }
    for (const ev of events) {
      if (ev.kind !== VisualEventKind.WaterEvaporate) sortedEvents.push(ev);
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
        gl.uniform1ui(this.loc(this.progSandCa, "uFrame"), this.frameIndex);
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
      this.spawnParticlesFromEvents(sortedEvents, simDt);
    }

    const aliveParticles = this.stepAndUploadParticles(paused ? 0 : simDt);

    // 6. Pack Characters & Projectiles for Composite
    const p = world.player;
    let charCount = 0;
    if (world.isAlive) {
      let heroFlags = 0;
      if (p.castAnimTimer > 0) {
        heroFlags |= 1;
        heroFlags |= (p.castSkill & 3) << 2;
        const prog = Math.max(0, Math.min(15, Math.floor((1 - p.castAnimTimer / Math.max(0.05, p.castDuration)) * 15)));
        heroFlags |= (prog & 15) << 4;
      }
      if (p.invulnTimer > 0.22) heroFlags |= 2;
      const dx = p.pos.x - p.prevPos.x;
      const dy = p.pos.y - p.prevPos.y;
      if (p.hasMoveTarget || dx * dx + dy * dy > 0.04) heroFlags |= 256;

      this.charPosBuf[0] = p.pos.x;
      this.charPosBuf[1] = p.pos.y;
      this.charPosBuf[2] = p.facing.x;
      this.charPosBuf[3] = p.facing.y;
      this.charMetaBuf[0] = p.radius;
      this.charMetaBuf[1] = p.animPhase;
      this.charMetaBuf[2] = 0;
      this.charMetaBuf[3] = heroFlags;
      charCount = 1;
    }

    for (const npc of world.npcs) {
      if (charCount >= kMaxChars) break;
      const o = charCount * 4;
      this.charPosBuf[o + 0] = npc.pos.x;
      this.charPosBuf[o + 1] = npc.pos.y;
      this.charPosBuf[o + 2] = npc.facing.x;
      this.charPosBuf[o + 3] = npc.facing.y;
      this.charMetaBuf[o + 0] = npc.radius;
      this.charMetaBuf[o + 1] = npc.animPhase;
      this.charMetaBuf[o + 2] = 1;
      this.charMetaBuf[o + 3] = (npc.id % 3) | (((npc.id * 37) & 63) << 2) | (npc.inWater ? 256 : 0);
      ++charCount;
    }
    for (const dn of world.dyingNpcs) {
      if (charCount >= kMaxChars) break;
      const o = charCount * 4;
      const deathByte = Math.max(0, Math.min(255, Math.round((dn.age / Math.max(0.01, dn.duration)) * 255)));
      this.charPosBuf[o + 0] = dn.pos.x;
      this.charPosBuf[o + 1] = dn.pos.y;
      this.charPosBuf[o + 2] = dn.facing.x;
      this.charPosBuf[o + 3] = dn.facing.y;
      this.charMetaBuf[o + 0] = dn.radius;
      this.charMetaBuf[o + 1] = dn.animPhase;
      this.charMetaBuf[o + 2] = 1;
      this.charMetaBuf[o + 3] = (dn.id % 3) | (((dn.id * 37) & 63) << 2) | 512 | (deathByte << 10);
      ++charCount;
    }

    let projCount = 0;
    for (const proj of world.projectiles) {
      if (projCount >= kMaxProjs) break;
      const o = projCount * 4;
      const spd = Math.hypot(proj.vel.x, proj.vel.y) || 1;
      this.projPosBuf[o + 0] = proj.pos.x;
      this.projPosBuf[o + 1] = proj.pos.y;
      this.projPosBuf[o + 2] = proj.vel.x / spd;
      this.projPosBuf[o + 3] = proj.vel.y / spd;
      this.projMetaBuf[o + 0] = proj.radius;
      this.projMetaBuf[o + 1] = 0;
      this.projMetaBuf[o + 2] = 0;
      this.projMetaBuf[o + 3] = 0;
      ++projCount;
    }

    const shake = world.screenShake;
    const shakeX = shake > 0.005 ? Math.sin(this.simTime * 57.3) * shake * 6.5 : 0;
    const shakeY = shake > 0.005 ? Math.cos(this.simTime * 68.1) * shake * 6.5 : 0;
    const shakeUvX = shakeX / kArenaW;
    const shakeUvY = shakeY / kArenaH;

    // 7. HD-2D 2.5D Composite Pass -> hdrRT
    {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.hdrRT.fbo);
      gl.viewport(0, 0, this.simW, this.simH);
      gl.disable(gl.BLEND);
      gl.useProgram(this.progComposite);

      this.bindTex(0, this.sandRT[this.sandParity].tex, this.progComposite, "uSandTex");
      this.bindTex(1, this.lightRT.tex, this.progComposite, "uLightTex");
      this.bindTex(2, this.velRT[this.velParity].tex, this.progComposite, "uVelTex");
      this.bindTex(3, this.dyeRT[this.dyeParity].tex, this.progComposite, "uDyeTex");
      this.bindTex(4, this.spriteAlbedoTex, this.progComposite, "uSpriteAlbedo");
      this.bindTex(5, this.spriteNormalTex, this.progComposite, "uSpriteNormal");

      gl.uniform2f(this.loc(this.progComposite, "uSimDim"), this.simW, this.simH);
      gl.uniform2i(this.loc(this.progComposite, "uSandDim"), kSandW, kSandH);
      gl.uniform1f(this.loc(this.progComposite, "uTime"), this.simTime);
      gl.uniform1f(this.loc(this.progComposite, "uHdrEncodeScale"), this.hdrEncodeScale);
      gl.uniform2f(this.loc(this.progComposite, "uShakeUv"), shakeUvX, shakeUvY);

      gl.uniform2f(this.loc(this.progComposite, "uPlayerPos"), p.pos.x, p.pos.y);
      gl.uniform2f(this.loc(this.progComposite, "uCursorPos"), cursorWorld.x, cursorWorld.y);
      gl.uniform1i(this.loc(this.progComposite, "uPlayerAlive"), world.isAlive ? 1 : 0);

      gl.uniform2f(this.loc(this.progComposite, "uMoveMarkerPos"), p.moveMarkerPos.x, p.moveMarkerPos.y);
      gl.uniform1f(this.loc(this.progComposite, "uMoveMarkerAlpha"), Math.min(1, p.moveMarkerTimer / 0.35));

      gl.uniform2f(this.loc(this.progComposite, "uFlashGhostPos"), p.flashGhostPos.x, p.flashGhostPos.y);
      gl.uniform1f(this.loc(this.progComposite, "uFlashGhostAlpha"), Math.min(1, p.flashGhostTimer / 0.42));
      gl.uniform1f(this.loc(this.progComposite, "uPlayerInvuln"), p.invulnTimer);

      gl.uniform2f(this.loc(this.progComposite, "uLolFlashOriginPos"), p.lolFlashOriginPos.x, p.lolFlashOriginPos.y);
      gl.uniform2f(this.loc(this.progComposite, "uLolFlashDestPos"), p.lolFlashDestPos.x, p.lolFlashDestPos.y);
      gl.uniform1f(this.loc(this.progComposite, "uLolFlashAlpha"), Math.min(1, p.lolFlashTimer / 0.46));

      gl.uniform2f(this.loc(this.progComposite, "uChaosRingPos"), p.chaosRingPos.x, p.chaosRingPos.y);
      gl.uniform1f(this.loc(this.progComposite, "uChaosRingAlpha"), Math.min(1, p.chaosRingTimer / 0.58));
      gl.uniform1f(this.loc(this.progComposite, "uChaosBlastRadius"), world.config.rBlastRadius);

      gl.uniform2f(this.loc(this.progComposite, "uRevivePos"), p.revivePos.x, p.revivePos.y);
      gl.uniform1f(this.loc(this.progComposite, "uReviveAlpha"), Math.min(1, p.reviveAnimTimer / 1.15));

      gl.uniform2f(this.loc(this.progComposite, "uHeartGrabPos"), p.heartGrabPos.x, p.heartGrabPos.y);
      gl.uniform1f(this.loc(this.progComposite, "uHeartGrabAlpha"), Math.min(1, p.heartGrabAnimTimer / 1.45));

      const heart = world.heartPickup;
      gl.uniform1i(this.loc(this.progComposite, "uHasHeart"), heart.active ? 1 : 0);
      gl.uniform2f(this.loc(this.progComposite, "uHeartPos"), heart.pos.x, heart.pos.y);
      gl.uniform1f(this.loc(this.progComposite, "uHeartRadius"), heart.radius);

      gl.uniform1i(this.loc(this.progComposite, "uCharCount"), charCount);
      if (charCount > 0) {
        gl.uniform4fv(this.loc(this.progComposite, "uCharPos[0]"), this.charPosBuf);
        gl.uniform4fv(this.loc(this.progComposite, "uCharMeta[0]"), this.charMetaBuf);
      }
      gl.uniform1i(this.loc(this.progComposite, "uProjCount"), projCount);
      if (projCount > 0) {
        gl.uniform4fv(this.loc(this.progComposite, "uProjPos[0]"), this.projPosBuf);
        gl.uniform4fv(this.loc(this.progComposite, "uProjMeta[0]"), this.projMetaBuf);
      }
      this.drawQuad();

      // 8. 2.5D Voxel Particles directly into hdrRT (additive RGB + emissive bloom feed!)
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
        Math.min(1, p.heartGrabAnimTimer / 1.45) * 0.7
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
