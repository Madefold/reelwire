import type { Item, Layer } from '../core/evaluate.ts';
import { findShader } from '../core/registry.ts';
import type { ParamValue, Project, ShaderDef } from '../core/types.ts';

export interface Source { image: TexImageSource; w: number; h: number; rotation?: number; key: string; kind: 'video' | 'image' | 'canvas' }
interface Target { tex: WebGLTexture; fbo: WebGLFramebuffer; w: number; h: number }
interface Prog { p: WebGLProgram; u: Map<string, WebGLUniformLocation | null> }
interface Tex { tex: WebGLTexture; key: string; used: number; w: number; h: number }

const VS = `#version 300 es
uniform vec4 box;uniform vec2 rot,canvas;uniform float flip;out vec2 v;
void main(){vec2 a=vec2(gl_VertexID&1,gl_VertexID>>1);v=a;vec2 q=(a-.5)*box.zw;q=vec2(q.x*rot.x-q.y*rot.y,q.x*rot.y+q.y*rot.x)+box.xy;vec2 c=q/canvas*2.-1.;gl_Position=vec4(c.x,c.y*flip,0,1);}`;
const LAYER = `#version 300 es
precision highp float;in vec2 v;out vec4 o;uniform sampler2D tex;uniform float opacity,turn;uniform vec2 size;
void main(){vec2 u=turn<.5?v:turn<1.5?vec2(v.y,1.-v.x):turn<2.5?1.-v:vec2(1.-v.y,v.x);vec2 d=min(v,1.-v)*size;float a=clamp(min(d.x,d.y)+.5,0.,1.);o=texture(tex,u)*(opacity*a);}`;
const HEAD = (d: ShaderDef) => `#version 300 es
precision highp float;precision highp int;in vec2 v;out vec4 _o;uniform float time,ratio,pass,progress;uniform vec2 resolution;uniform sampler2D src_,from_,to_;
${d.params.map(p => `uniform ${p.type === 'color' ? 'vec3' : 'float'} ${p.name};`).join('')}
${d.kind === 'effect' ? 'vec4 src(vec2 uv){vec4 c=texture(src_,vec2(uv.x,1.-uv.y));return c.a>0.?vec4(c.rgb/c.a,c.a):vec4(0);}' : ''}
${d.kind === 'transition' ? 'vec4 getFromColor(vec2 p){return texture(from_,vec2(p.x,1.-p.y));}vec4 getToColor(vec2 p){return texture(to_,vec2(p.x,1.-p.y));}' : ''}
#line 1
`;
const TAIL = { effect: 'void main(){vec4 c=clamp(effect(vec2(v.x,1.-v.y)),0.,1.);_o=vec4(c.rgb*c.a,c.a);}', transition: 'void main(){_o=clamp(transition(vec2(v.x,1.-v.y)),0.,1.);}', generator: 'void main(){vec4 c=clamp(generate(vec2(v.x,1.-v.y)),0.,1.);_o=vec4(c.rgb*c.a,c.a);}' };

export class ShaderError extends Error {}
/** The soft copy behind a picture that does not fill the frame: how large it is, and what is done to it. */
const SOFT = { side: 240, look: ([['blur', { amount: 1 }], ['color', { exposure: -0.4 }]] as const).map(([id, params]) => ({ def: findShader(null, 'effect', id)!, params })) };
/** A picture that misses the shape of the canvas by less than this fills it. */
const SAME = 0.0075;
const rgb = (h: string): [number, number, number] => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];

/** Draws one frame with WebGL2. Knows nothing about time or files. */
export interface Box { id: string; x: number; y: number; w: number; h: number; r: number }

export class Compositor {
  readonly canvas: OffscreenCanvas;
  readonly gl: WebGL2RenderingContext;
  private progs = new Map<string, Prog>();
  private free: Target[] = [];
  private busy: Target[] = [];
  private textures = new Map<string, Tex>();
  private frame = 0;
  uploads = 0;
  /** Where each clip was drawn, as fractions of the canvas, bottom layer first. */
  boxes: Box[] = [];

  constructor(canvas: OffscreenCanvas) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, premultipliedAlpha: true, powerPreference: 'high-performance' });
    if (!gl) throw new Error('This browser cannot draw the picture. Open Reelwire in the newest Chrome, Edge or Firefox.');
    this.gl = gl; gl.bindVertexArray(gl.createVertexArray()); gl.enable(gl.BLEND); gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  }
  resize(w: number, h: number) { if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; for (const t of this.free) { this.gl.deleteTexture(t.tex); this.gl.deleteFramebuffer(t.fbo); } this.free = []; } }

  private program(key: string, fs: string): Prog {
    let r = this.progs.get(key); if (r) return r;
    const { gl } = this;
    const make = (type: number, s: string) => { const x = gl.createShader(type)!; gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) { const log = gl.getShaderInfoLog(x) ?? 'unknown error'; gl.deleteShader(x); throw new ShaderError(log.replace(/\0/g, '').trim()); } return x; };
    const p = gl.createProgram()!; gl.attachShader(p, make(gl.VERTEX_SHADER, VS)); gl.attachShader(p, make(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new ShaderError(gl.getProgramInfoLog(p) ?? 'link error');
    r = { p, u: new Map() }; this.progs.set(key, r); return r;
  }
  shader(d: ShaderDef): Prog { return this.program(`${d.kind}:${d.id}:${d.glsl}:${d.params.map(p => p.name + p.type).join()}`, HEAD(d) + d.glsl + '\n' + TAIL[d.kind]); }
  private u(p: Prog, n: string) { let l = p.u.get(n); if (l === undefined) p.u.set(n, (l = this.gl.getUniformLocation(p.p, n))); return l; }

  private target(w: number, h: number): Target {
    const { gl } = this; w = Math.max(2, Math.round(w)); h = Math.max(2, Math.round(h));
    let i = this.free.findIndex(t => t.w === w && t.h === h), t: Target;
    if (i >= 0) t = this.free.splice(i, 1)[0];
    else {
      const tex = gl.createTexture()!, fbo = gl.createFramebuffer()!; gl.bindTexture(gl.TEXTURE_2D, tex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h); this.params(false);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0); t = { tex, fbo, w, h };
    }
    this.busy.push(t); gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); return t;
  }
  private params(mip: boolean) { const { gl } = this; gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); }

  private upload(slot: string, s: Source, shownWidth: number): WebGLTexture {
    const { gl } = this; let t = this.textures.get(slot);
    if (!t) { t = { tex: gl.createTexture()!, key: '', used: 0, w: 0, h: 0 }; this.textures.set(slot, t); }
    t.used = this.frame; gl.bindTexture(gl.TEXTURE_2D, t.tex);
    if (t.key !== s.key) {
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, s.kind === 'canvas');
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, s.image); this.uploads++;
      const mip = s.kind === 'image' || s.w > shownWidth * 2.2; if (mip) gl.generateMipmap(gl.TEXTURE_2D);
      this.params(mip); t.key = s.key;
    }
    return t.tex;
  }
  private quad(p: Prog, to: Target | null, x: number, y: number, w: number, h: number, deg = 0) {
    const { gl } = this, W = to?.w ?? this.canvas.width, H = to?.h ?? this.canvas.height, a = (deg * Math.PI) / 180;
    gl.bindFramebuffer(gl.FRAMEBUFFER, to?.fbo ?? null); gl.viewport(0, 0, W, H); gl.uniform4f(this.u(p, 'box'), x, y, w, h); gl.uniform2f(this.u(p, 'rot'), Math.cos(a), Math.sin(a)); gl.uniform2f(this.u(p, 'canvas'), W, H); gl.uniform1f(this.u(p, 'flip'), to ? 1 : -1);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  private blend(mode: string) { const { gl } = this; if (mode === 'copy') gl.blendFunc(gl.ONE, gl.ZERO); else if (mode === 'add') gl.blendFunc(gl.ONE, gl.ONE); else if (mode === 'screen') gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR); else if (mode === 'multiply') gl.blendFunc(gl.DST_COLOR, gl.ONE_MINUS_SRC_ALPHA); else gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); }
  private bind(p: Prog, name: string, tex: WebGLTexture, unit: number) { const { gl } = this; gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(this.u(p, name), unit); gl.activeTexture(gl.TEXTURE0); }

  private runShader(d: ShaderDef, params: Record<string, ParamValue>, to: Target | null, o: { time: number; tex?: Record<string, WebGLTexture>; progress?: number; pass?: number; blend?: string }) {
    const { gl } = this, p = this.shader(d), W = to?.w ?? this.canvas.width, H = to?.h ?? this.canvas.height; gl.useProgram(p.p);
    Object.entries(o.tex ?? {}).forEach(([n, t], i) => this.bind(p, n, t, i));
    gl.uniform1f(this.u(p, 'time'), o.time); gl.uniform1f(this.u(p, 'ratio'), W / H); gl.uniform1f(this.u(p, 'pass'), o.pass ?? 0); gl.uniform1f(this.u(p, 'progress'), o.progress ?? 0); gl.uniform2f(this.u(p, 'resolution'), W, H);
    for (const q of d.params) { const v = params[q.name] ?? q.default, l = this.u(p, q.name); if (q.type === 'color') gl.uniform3f(l, ...rgb(String(v))); else gl.uniform1f(l, Number(v)); }
    this.blend(o.blend ?? 'copy'); this.quad(p, to, W / 2, H / 2, W, H);
  }
  private effects(L: Layer, t: Target): Target {
    for (const e of L.effects) for (let pass = 0; pass < (e.def.passes ?? 1); pass++) { const n = this.target(t.w, t.h); this.runShader(e.def, e.params, n, { time: L.t, tex: { src_: t.tex }, pass }); t = n; }
    return t;
  }

  /** Draws a layer onto `to` (or the screen), with its own transform, effects and opacity. */
  private layer(p: Project, L: Layer, sources: Map<string, Source>, to: Target | null, blend: string) {
    const { gl } = this, W = this.canvas.width, H = this.canvas.height, c = L.clip;
    if (L.opacity <= 0 || L.scale === 0) return;
    let tex: WebGLTexture, w: number, h: number, turn = 0;
    if (c.type === 'generator') {
      const d = findShader(p, 'generator', c.generator!.type); if (!d) return;
      const t = this.target(W, H); this.runShader(d, c.generator!.params, t, { time: L.t }); tex = t.tex; w = W; h = H;
    } else {
      const s = sources.get(c.id); if (!s) return;
      const k = c.type === 'text' || c.fit === 'none' ? (c.type === 'text' ? 1 : W / p.width) : c.fit === 'cover' ? Math.max(W / s.w, H / s.h) : Math.min(W / s.w, H / s.h);
      w = s.w * k; h = s.h * k; turn = (s.rotation ?? 0) / 90;
      // A canvas has whole pixels, so its shape is never exactly that of the video. Without this a dark line would show at the edges.
      if (c.type !== 'text' && c.fit !== 'none' && Math.abs(w / W - 1) < SAME && Math.abs(h / H - 1) < SAME) { w = W; h = H; } tex = this.upload(c.id, s, w * L.scale);
    }
    const lp = this.program('layer', LAYER);
    const raw = tex!, was = turn, draw = (t: Target | null, x: number, y: number, ww: number, hh: number, deg: number, op: number, bl: string, src: WebGLTexture, tn: number) => { gl.useProgram(lp.p); this.bind(lp, 'tex', src, 0); gl.uniform1f(this.u(lp, 'opacity'), op); gl.uniform1f(this.u(lp, 'turn'), tn); gl.uniform2f(this.u(lp, 'size'), ww, hh); this.blend(bl); this.quad(lp, t, x, y, ww, hh, deg); };
    if (L.effects.length) {
      const k = Math.min(c.scale || 1, Math.max(W, H) / Math.max(w, h, 1)) || 1, q = Math.min(2, Math.max(0.05, k));
      let t = this.target(w * q, h * q); draw(t, t.w / 2, t.h / 2, t.w, t.h, 0, 1, 'copy', tex, turn); t = this.effects(L, t); tex = t.tex; turn = 0;
    }
    if (c.fit === 'blur') {
      // Made smaller in steps, because fine patterns would flicker otherwise.
      const q = SOFT.side / Math.max(W, H), z = Math.max(W / w, H / h) * 1.03, big = Math.min(1, q * 4); let t = this.target(W * big, H * big);
      for (const [src, tn] of tex === raw ? [[raw, was]] as const : [[raw, was], [tex, 0]] as const) draw(t, t.w / 2, t.h / 2, w * z * big, h * z * big, 0, 1, 'normal', src, tn);
      while (t.h > H * q * 1.5) { const n = this.target(Math.max(t.w / 2, W * q), Math.max(t.h / 2, H * q)); draw(n, n.w / 2, n.h / 2, n.w, n.h, 0, 1, 'copy', t.tex, 0); t = n; }
      t = this.effects({ ...L, effects: SOFT.look.map(e => ({ ...e, params: { ...e.params } })) }, t); draw(to, W / 2, H / 2, W, H, 0, L.opacity, blend, t.tex, 0);
    }
    this.boxes.push({ id: c.id, x: 0.5 + L.x, y: 0.5 + L.y, w: (w * L.scale) / W, h: (h * L.scale) / H, r: L.rotation });
    draw(to, (0.5 + L.x) * W, (0.5 + L.y) * H, w * L.scale, h * L.scale, L.rotation, L.opacity, blend, tex, turn);
  }

  render(p: Project, items: Item[], sources: Map<string, Source>) {
    const { gl } = this, W = this.canvas.width, H = this.canvas.height; this.frame++; this.boxes = [];
    // Adjustment clips need to read what is below them, so then the picture is built off screen first.
    const adjusts = items.some(i => i.kind === 'layer' && i.layer.clip.type === 'adjustment' && i.layer.effects.length);
    let base: Target | null = adjusts ? this.target(W, H) : null;
    const [r, g, b] = rgb(p.background); gl.bindFramebuffer(gl.FRAMEBUFFER, base?.fbo ?? null); gl.viewport(0, 0, W, H); gl.clearColor(r, g, b, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    for (const it of items) {
      if (it.kind === 'layer') {
        if (it.layer.clip.type !== 'adjustment') { this.layer(p, it.layer, sources, base, it.layer.clip.blend); continue; }
        if (!base || !it.layer.effects.length) continue;
        const t = this.effects(it.layer, base), lp = this.program('layer', LAYER); gl.useProgram(lp.p); this.bind(lp, 'tex', t.tex, 0); gl.uniform1f(this.u(lp, 'opacity'), it.layer.opacity); gl.uniform1f(this.u(lp, 'turn'), 0); gl.uniform2f(this.u(lp, 'size'), W, H); this.blend('normal'); this.quad(lp, base, W / 2, H / 2, W, H);
      } else {
        const a = this.target(W, H); if (it.from) this.layer(p, it.from, sources, a, 'normal');
        const z = this.target(W, H); this.layer(p, it.to, sources, z, 'normal');
        this.runShader(it.def, it.params, base, { time: it.to.t, tex: { from_: a.tex, to_: z.tex }, progress: it.progress, blend: 'normal' });
      }
    }
    if (base) { const lp = this.program('layer', LAYER); gl.useProgram(lp.p); this.bind(lp, 'tex', base.tex, 0); gl.uniform1f(this.u(lp, 'opacity'), 1); gl.uniform1f(this.u(lp, 'turn'), 0); gl.uniform2f(this.u(lp, 'size'), W, H); this.blend('copy'); this.quad(lp, null, W / 2, H / 2, W, H); }
    this.free.push(...this.busy); this.busy = [];
    while (this.free.length > 12) { const t = this.free.shift()!; gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fbo); }
    for (const [k, t] of this.textures) if (this.frame - t.used > 90) { gl.deleteTexture(t.tex); this.textures.delete(k); }
  }
}
