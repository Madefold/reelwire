import type { Op } from './ops.ts';
import { FONTS, type Param, type Project, type ShaderDef, type ShaderKind } from './types.ts';

export const FONTS_LIST: readonly string[] = FONTS;

/**
 * Shader conventions, the same for every kind:
 *  - uv runs from (0,0) bottom-left to (1,1) top-right, as in Shadertoy and gl-transitions.
 *  - every parameter is a uniform with its own name (number -> float, color -> vec3, bool -> float 0/1).
 *  - `time` is seconds since the clip started, `resolution` is the size in pixels, `ratio` is width / height.
 *  effect:     vec4 effect(vec2 uv)      read the picture with src(uv)
 *  transition: vec4 transition(vec2 uv)  read with getFromColor(uv) and getToColor(uv), driven by `progress` 0..1
 *  generator:  vec4 generate(vec2 uv)
 */
const n = (name: string, def: number, min: number, max: number, step = 0.01): Param => ({ name, type: 'number', default: def, min, max, step });
const c = (name: string, def: string): Param => ({ name, type: 'color', default: def });

// Region dimensions use the shorter edge so equal radii stay circular in portrait and landscape.
const region = (): Param[] => [n('centreX',.5,0,1), n('centreY',.5,0,1), n('radiusX',.32,.01,2), n('radiusY',.32,.01,2), n('angle',0,-180,180,1), n('feather',.08,0,1)];
const regionShader = `
float coverage(vec2 uv,float rect){
  vec2 p=(uv-vec2(centreX,1.-centreY))*resolution/min(resolution.x,resolution.y);
  float a=radians(angle);
  p=abs(mat2(cos(a),sin(a),-sin(a),cos(a))*p)/vec2(radiusX,radiusY);
  float d=mix(length(p),max(p.x,p.y),rect);
  float w=max(feather*.5,fwidth(d)*.5+.00001);
  return 1.-smoothstep(1.-w,1.+w,d);
}`;

const effects: ShaderDef[] = [
  { id: 'color', kind: 'effect', name: 'Colour', description: 'Exposure, contrast, saturation, warmth and tint.',
    params: [n('exposure', 0, -2, 2), n('contrast', 1, 0, 2), n('saturation', 1, 0, 2), n('warmth', 0, -1, 1), n('tint', 0, -1, 1)],
    glsl: `vec4 effect(vec2 uv){vec4 c=src(uv);c.rgb*=exp2(exposure);c.rgb*=vec3(1.+warmth*.18,1.+tint*.12,1.-warmth*.18);c.rgb=(c.rgb-.5)*contrast+.5;float l=dot(c.rgb,vec3(.2126,.7152,.0722));c.rgb=mix(vec3(l),c.rgb,saturation);return c;}` },
  { id: 'blur', kind: 'effect', name: 'Blur', description: 'Soft gaussian blur.', params: [n('amount', 0.3, 0, 1)], passes: 2,
    glsl: `vec4 effect(vec2 uv){float r=amount*amount*resolution.y*.09;vec2 d=(pass<.5?vec2(1,0):vec2(0,1))/resolution;vec4 s=vec4(0);float w=0.;for(int i=-14;i<=14;i++){float x=float(i)/14.;float g=exp(-4.*x*x);vec4 c=src(clamp(uv+d*x*r,0.,1.));s.rgb+=c.rgb*c.a*g;s.a+=c.a*g;w+=g;}return s.a>0.?vec4(s.rgb/s.a,s.a/w):vec4(0);}` },
  { id: 'vignette', kind: 'effect', name: 'Vignette', description: 'Darkens the edges to pull the eye to the centre.', params: [n('amount', 0.5, 0, 1), n('softness', 0.55, 0.05, 1)],
    glsl: `vec4 effect(vec2 uv){vec4 c=src(uv);float d=length((uv-.5)*vec2(1.,.85))*1.35;c.rgb*=1.-amount*smoothstep(1.-softness,1.15,d);return c;}` },
  { id: 'grain', kind: 'effect', name: 'Film grain', description: 'Moving film grain.', params: [n('amount', 0.2, 0, 1)],
    glsl: `float h(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}vec4 effect(vec2 uv){vec4 c=src(uv);float g=h(floor(uv*resolution*.75)+floor(time*24.)*7.13)-.5;c.rgb+=g*amount*.45*(1.-.5*dot(c.rgb,vec3(.333)));return c;}` },
  { id: 'mono', kind: 'effect', name: 'Mono tint', description: 'Black and white, optionally toned with a colour.', params: [n('amount', 1, 0, 1), c('tone', '#ffffff')],
    glsl: `vec4 effect(vec2 uv){vec4 c=src(uv);float l=dot(c.rgb,vec3(.2126,.7152,.0722));vec3 t=mix(tone,vec3(1),l);c.rgb=mix(c.rgb,l*t,amount);return c;}` },
  { id: 'glow', kind: 'effect', name: 'Glow', description: 'Bright areas bloom.', params: [n('amount', 0.5, 0, 2), n('threshold', 0.6, 0, 1)],
    glsl: `vec4 effect(vec2 uv){vec4 c=src(uv);vec3 s=vec3(0);float w=0.;for(int i=0;i<32;i++){float a=float(i)*2.39996;float r=sqrt(float(i)/32.);vec2 o=vec2(cos(a),sin(a))*r*.05*vec2(1./ratio,1.);vec3 k=src(clamp(uv+o,0.,1.)).rgb;float g=1.-r*.7;s+=max(k-threshold,0.)*g;w+=g;}c.rgb+=s/w*amount*3.;return c;}` },
  { id: 'glitch', kind: 'effect', name: 'Glitch', description: 'Digital tearing with split colours.', params: [n('amount', 0.4, 0, 1), n('speed', 8, 1, 30, 1)],
    glsl: `float h(float x){return fract(sin(x*127.1)*43758.5453);}vec4 effect(vec2 uv){float t=floor(time*speed);float b=floor(uv.y*18.);float k=step(1.-amount*.55,h(b+t*3.7));float o=(h(b*1.7+t)-.5)*.16*amount*k;float s=.012*amount*(.4+k);vec4 c=src(vec2(clamp(uv.x+o,0.,1.),uv.y));c.r=src(vec2(clamp(uv.x+o+s,0.,1.),uv.y)).r;c.b=src(vec2(clamp(uv.x+o-s,0.,1.),uv.y)).b;return c;}` },
  { id: 'pixelate', kind: 'effect', name: 'Pixelate', description: 'Big square pixels. Useful for hiding faces or text.', params: [n('size', 0.3, 0.02, 1)],
    glsl: `vec4 effect(vec2 uv){float k=mix(220.,10.,sqrt(size));vec2 g=vec2(k*ratio,k);return src((floor(uv*g)+.5)/g);}` },
  { id: 'sharpen', kind: 'effect', name: 'Sharpen', description: 'Crisper edges.', params: [n('amount', 0.4, 0, 2)],
    glsl: `vec4 effect(vec2 uv){vec2 p=1.2/resolution;vec4 c=src(uv);vec3 b=(src(uv+vec2(p.x,0)).rgb+src(uv-vec2(p.x,0)).rgb+src(uv+vec2(0,p.y)).rgb+src(uv-vec2(0,p.y)).rgb)*.25;c.rgb+=(c.rgb-b)*amount*2.;return c;}` },
  { id: 'chromakey', kind: 'effect', name: 'Green screen', description: 'Removes a background colour.', params: [c('key', '#00d000'), n('tolerance', 0.32, 0, 1), n('softness', 0.12, 0.01, 0.5)],
    glsl: `vec2 cc(vec3 c){return vec2(-.1687*c.r-.3313*c.g+.5*c.b,.5*c.r-.4187*c.g-.0813*c.b);}vec4 effect(vec2 uv){vec4 c=src(uv);float d=distance(cc(c.rgb),cc(key));float a=smoothstep(tolerance*.5,tolerance*.5+softness,d);float sp=max(c.g-max(c.r,c.b),0.);if(key.g>key.r&&key.g>key.b)c.g-=sp*(1.-a*.5);c.a*=a;return c;}` },
  { id: 'crop', kind: 'effect', name: 'Crop and round', description: 'Trims the edges and rounds the corners.', params: [n('left', 0, 0, 0.9), n('right', 0, 0, 0.9), n('top', 0, 0, 0.9), n('bottom', 0, 0, 0.9), n('radius', 0, 0, 0.5)],
    glsl: `vec4 effect(vec2 uv){vec4 c=src(uv);vec2 a=vec2(left,bottom),b=vec2(1.-right,1.-top);vec2 s=(b-a)*.5*resolution;vec2 p=(uv-(a+b)*.5)*resolution;float r=radius*min(s.x,s.y)*2.;vec2 q=abs(p)-s+r;float d=length(max(q,0.))+min(max(q.x,q.y),0.)-r;c.a*=1.-smoothstep(-.7,.7,d);return c;}` },
  { id: 'mirror', kind: 'effect', name: 'Flip', description: 'Flips the picture.', params: [{ name: 'horizontal', type: 'bool', default: true }, { name: 'vertical', type: 'bool', default: false }],
    glsl: `vec4 effect(vec2 uv){return src(vec2(mix(uv.x,1.-uv.x,horizontal),mix(uv.y,1.-uv.y,vertical)));}` },
  { id: 'shake', kind: 'effect', name: 'Camera shake', description: 'Handheld wobble, zoomed in slightly to hide the edges.', params: [n('amount', 0.3, 0, 1), n('speed', 6, 1, 20, 0.5)],
    glsl: `vec4 effect(vec2 uv){float t=time*speed;vec2 o=vec2(sin(t*1.1)+sin(t*2.3+1.)*.6,cos(t*1.4)+sin(t*2.9+2.)*.6)*.012*amount;return src((uv-.5)*(1.-.05*amount)+.5+o);}` },
  { id: 'shapeMask', kind: 'effect', name: 'Shape mask', description: 'Reveal a circle or rectangle. Animate its centre or invert the cutout.',
    params: [...region(), { name: 'rectangle', type: 'bool', default: false }, { name: 'invert', type: 'bool', default: false }],
    glsl: regionShader + `vec4 effect(vec2 uv){
      vec4 col=src(uv); float m=coverage(uv,rectangle);
      col.a*=mix(m,1.-m,invert); return col;
    }` },
  { id: 'spotMosaic', kind: 'effect', name: 'Spot mosaic', description: 'Pixelate a movable region. Use keyframes to follow motion.',
    params: [...region(), n('blockSize', .035, .005, .15, .005), { name: 'rectangle', type: 'bool', default: false }],
    glsl: regionShader + `vec4 effect(vec2 uv){
      vec2 cell=blockSize*min(1.,ratio)/vec2(ratio,1.);
      vec4 col=src(uv); vec4 tile=src((floor(uv/cell)+.5)*cell);
      col.rgb=mix(col.rgb,tile.rgb,coverage(uv,rectangle)); return col;
    }` },
  { id: 'splitTone', kind: 'effect', name: 'Split tone', description: 'Tint shadows and highlights separately for a cinematic grade.',
    params: [c('shadows','#156687'), c('highlights','#ffae62'), n('amount',.45,0,1), n('balance',.5,0,1)],
    glsl: `vec4 effect(vec2 uv){
      vec4 col=src(uv); vec3 l=vec3(.2126,.7152,.0722); float y=dot(col.rgb,l);
      vec3 tint=mix(shadows,highlights,smoothstep(balance-.3,balance+.3,y));
      col.rgb+=(tint-dot(tint,l))*amount*3.*y*(1.-y); return col;
    }` },
  { id: 'lensSplit', kind: 'effect', name: 'Lens split', description: 'Separate red and blue toward the edges of the lens.',
    params: [n('amount',.3,-1,1),n('centreX',.5,0,1),n('centreY',.5,0,1)],
    glsl: `vec4 effect(vec2 uv){
      vec2 p=uv-vec2(centreX,1.-centreY); vec2 d=p*dot(p,p)*amount*.18;
      vec4 col=src(uv); col.r=src(uv+d).r; col.b=src(uv-d).b; return col;
    }` },
];

const transitions: ShaderDef[] = [
  { id: 'dissolve', kind: 'transition', name: 'Dissolve', description: 'Cross-fade. The quiet default.', params: [], glsl: `vec4 transition(vec2 uv){return mix(getFromColor(uv),getToColor(uv),progress);}` },
  { id: 'dip', kind: 'transition', name: 'Dip to colour', description: 'Fades through a solid colour. Good for a change of chapter.', params: [c('color', '#000000')],
    glsl: `vec4 transition(vec2 uv){vec4 k=vec4(color,1);return progress<.5?mix(getFromColor(uv),k,smoothstep(0.,1.,progress*2.)):mix(k,getToColor(uv),smoothstep(0.,1.,progress*2.-1.));}` },
  { id: 'slide', kind: 'transition', name: 'Slide', description: 'The new shot pushes the old one out. Angle 0 moves left, 90 moves up.', params: [n('angle', 0, 0, 360, 90)],
    glsl: `vec4 transition(vec2 uv){float p=1.-pow(1.-progress,3.);float a=radians(angle);vec2 d=-vec2(cos(a),-sin(a));vec2 f=uv-d*p;vec2 g=f+d;bool i=f.x>=0.&&f.x<=1.&&f.y>=0.&&f.y<=1.;return i?getFromColor(f):getToColor(clamp(g,0.,1.));}` },
  { id: 'wipe', kind: 'transition', name: 'Wipe', description: 'A soft edge sweeps across.', params: [n('angle', 0, 0, 360, 15), n('softness', 0.08, 0, 0.5)],
    glsl: `vec4 transition(vec2 uv){float a=radians(angle);vec2 d=vec2(cos(a),sin(a));float x=dot(uv-.5,d)/(abs(d.x)+abs(d.y))+.5;float s=softness+.001;return mix(getToColor(uv),getFromColor(uv),smoothstep(0.,1.,(x-progress*(1.+2.*s)+s)/s));}` },
  { id: 'zoom', kind: 'transition', name: 'Zoom through', description: 'Pushes in fast through the cut. Energetic.', params: [n('strength', 0.6, 0, 1.5)],
    glsl: `vec4 z(vec2 uv,float s,bool a){vec4 k=vec4(0);for(int i=0;i<10;i++){float q=s*(1.-float(i)*.035);vec2 p=clamp((uv-.5)*q+.5,0.,1.);k+=a?getFromColor(p):getToColor(p);}return k/10.;}vec4 transition(vec2 uv){float e=progress*progress*(3.-2.*progress);vec4 a=z(uv,1.-e*strength*.8,true);vec4 b=z(uv,1.+(1.-e)*strength*.5,false);return mix(a,b,smoothstep(.35,.65,progress));}` },
  { id: 'whip', kind: 'transition', name: 'Whip pan', description: 'Fast sideways blur, as if the camera whipped round.', params: [],
    glsl: `vec4 transition(vec2 uv){float e=progress*progress*(3.-2.*progress);float b=sin(progress*3.14159)*.22;vec4 k=vec4(0);for(int i=0;i<18;i++){float x=uv.x+e+(float(i)/17.-.5)*b;k+=x<1.?getFromColor(vec2(max(x,0.),uv.y)):getToColor(vec2(min(x-1.,1.),uv.y));}return k/18.;}` },
  { id: 'iris', kind: 'transition', name: 'Iris', description: 'Opens from the centre as a circle.', params: [n('softness', 0.03, 0.001, 0.4)],
    glsl: `vec4 transition(vec2 uv){float d=length((uv-.5)*vec2(ratio,1.));float r=progress*(length(vec2(ratio,1.))*.5+softness);return mix(getToColor(uv),getFromColor(uv),smoothstep(r-softness,r,d));}` },
  { id: 'glitchcut', kind: 'transition', name: 'Glitch cut', description: 'Digital tearing across the cut.', params: [],
    glsl: `float h(float x){return fract(sin(x*91.7)*43758.5);}vec4 transition(vec2 uv){float k=sin(progress*3.14159);float t=floor(progress*12.);float o=(h(floor(uv.y*24.)+t)-.5)*.3*k;vec2 p=vec2(fract(uv.x+o),uv.y);float s=.03*k;bool a=h(floor(uv.y*8.)+t*2.)>progress;vec4 c=a?getFromColor(p):getToColor(p);vec2 q=vec2(fract(p.x+s),p.y);c.r=(a?getFromColor(q):getToColor(q)).r;return c;}` },
  { id: 'lightLeak', kind: 'transition', name: 'Light leak', description: 'A warm flare sweeps through the cut.',
    params: [c('tint','#ff953c'),n('intensity',.85,0,2)],
    glsl: `vec4 transition(vec2 uv){
      float t=smoothstep(0.,1.,progress); float x=uv.x+.25*(uv.y-.5)-mix(-.5,1.5,t);
      vec4 col=mix(getFromColor(uv),getToColor(uv),smoothstep(.2,.8,t));
      col.rgb+=col.a*intensity*4.*t*(1.-t)*(tint*exp(-5.*x*x)+.5*exp(-55.*x*x)); return col;
    }` },
  { id: 'spinZoom', kind: 'transition', name: 'Spin zoom', description: 'Twist into the next shot with a fast punch in.',
    params: [n('turn',60,-180,180,1),n('punch',.7,0,2)],
    glsl: `vec4 transition(vec2 uv){
      float t=smoothstep(0.,1.,progress); float k=4.*t*(1.-t);
      vec2 aspect=vec2(ratio,1.); vec2 p=(uv-.5)*aspect/(1.+punch*k);
      float a=radians(turn)*t; float b=a-radians(turn);
      vec2 u=mat2(cos(a),sin(a),-sin(a),cos(a))*p/aspect+.5;
      vec2 v2=mat2(cos(b),sin(b),-sin(b),cos(b))*p/aspect+.5;
      return mix(getFromColor(1.-abs(mod(u,2.)-1.)),getToColor(1.-abs(mod(v2,2.)-1.)),smoothstep(.3,.7,t));
    }` },
  { id: 'stagger', kind: 'transition', name: 'Staggered strips', description: 'Reveal the next shot in cascading vertical strips.',
    params: [n('strips',8,2,24,1),n('delay',.45,0,.9)],
    glsl: `vec4 transition(vec2 uv){
      float i=min(strips-1.,floor(uv.x*strips))/(strips-1.);
      float y=smoothstep(0.,1.,(progress-delay*i)/(1.-delay));
      return mix(getFromColor(uv),getToColor(uv),smoothstep(-.01,.01,uv.y+1.02*y-1.01));
    }` },
];

const generators: ShaderDef[] = [
  { id: 'solid', kind: 'generator', name: 'Solid colour', description: 'A flat colour.', params: [c('color', '#20242c')], glsl: `vec4 generate(vec2 uv){return vec4(color,1);}` },
  { id: 'gradient', kind: 'generator', name: 'Gradient', description: 'Two colours that drift slowly.', params: [c('from', '#1b2a41'), c('to', '#d98e5f'), n('angle', 35, 0, 360, 1), n('drift', 0.3, 0, 1)],
    glsl: `vec4 generate(vec2 uv){float a=radians(angle+sin(time*.5)*drift*40.);float t=dot(uv-.5,vec2(cos(a),sin(a)))+.5;t+=sin(uv.x*3.+time*.7)*.08*drift;vec3 k=mix(from,to,smoothstep(0.,1.,t));float g=fract(sin(dot(uv*resolution,vec2(12.9898,78.233)))*43758.5453);return vec4(k+(g-.5)/160.,1);}` },
  { id: 'waves', kind: 'generator', name: 'Paper waves', description: 'Layered moving waves.', params: [c('back', '#f0d9b5'), c('front', '#29435c'), n('layers', 5, 2, 8, 1), n('speed', 0.4, 0, 2)],
    glsl: `vec4 generate(vec2 uv){vec3 k=back;for(float i=0.;i<8.;i++){if(i>=layers)break;float f=(i+1.)/layers;float y=.78-f*.62+sin(uv.x*(3.+i*1.3)*ratio*.5+time*speed*(1.+i*.25)+i*1.9)*.05;float e=smoothstep(y+1.5/resolution.y,y,uv.y);float sh=smoothstep(y+.045,y,uv.y)*.16;k=mix(k*(1.-sh),mix(back,front,f),e);}return vec4(k,1);}` },
  { id: 'dots', kind: 'generator', name: 'Halftone', description: 'Dots that pulse outward.', params: [c('back', '#14171c'), c('ink', '#e8b04a'), n('count', 26, 6, 60, 1)],
    glsl: `vec4 generate(vec2 uv){vec2 p=uv*vec2(ratio,1.)*count;vec2 g=floor(p)+.5;float d=length(g/count-vec2(ratio,1.)*.5);float r=.12+.3*(.5+.5*sin(d*9.-time*2.));float w=fwidth(p.x);return vec4(mix(ink,back,smoothstep(r-w,r+w,length(p-g))),1);}` },
];

export const BUILTINS: ShaderDef[] = [...effects, ...transitions, ...generators];

export function findShader(p: Pick<Project, 'extensions'> | null, kind: ShaderKind, id: string): ShaderDef | undefined {
  return p?.extensions.find(d => d.kind === kind && d.id === id) ?? BUILTINS.find(d => d.kind === kind && d.id === id);
}
export function listShaders(p: Pick<Project, 'extensions'> | null, kind: ShaderKind): ShaderDef[] {
  return [...BUILTINS.filter(d => d.kind === kind && !p?.extensions.some(e => e.kind === kind && e.id === d.id)), ...(p?.extensions.filter(d => d.kind === kind) ?? [])];
}
/** Takes the shaders a project brought itself out of the picture, for when one of them may have stopped the graphics card. */
export function withoutOwn(p: Project): Op[] {
  const own = (kind: ShaderKind, id?: string) => p.extensions.some(x => x.kind === kind && x.id === id), out: Op[] = [];
  for (const c of p.tracks.flatMap(t => t.clips)) {
    for (const f of c.effects) if (f.enabled && own('effect', f.type)) out.push({ op: 'updateEffect', clip: c.id, effect: f.id, enabled: false });
    if (own('transition', c.transition?.type)) out.push({ op: 'setTransition', clip: c.id, type: own('transition', 'dissolve') ? null : 'dissolve', duration: c.transition!.duration });
    if (own('generator', c.generator?.type)) out.push({ op: 'updateClips', clips: [c.id], set: { generator: { type: 'solid', params: {} } } });
  }
  return out;
}

export interface AnimDef { id: string; name: string; textOnly?: boolean }
export const ANIMATIONS: AnimDef[] = [
  { id: 'fade', name: 'Fade' }, { id: 'rise', name: 'Rise' }, { id: 'drop', name: 'Drop' }, { id: 'left', name: 'From left' }, { id: 'right', name: 'From right' },
  { id: 'zoom', name: 'Zoom' }, { id: 'pop', name: 'Pop' }, { id: 'spin', name: 'Spin' }, { id: 'type', name: 'Typewriter', textOnly: true },
];

export interface TextStyle { id: string; name: string; text: Partial<import('./types.ts').TextProps>; y?: number; /** Made for captions, with this many words at a time. */ words?: number }
export const TEXT_STYLES: TextStyle[] = [
  { id: 'title', name: 'Title', text: { font: 'Anton', size: 16, weight: 400, letterSpacing: 0.01, lineHeight: 1.05 } },
  { id: 'headline', name: 'Headline', text: { font: 'Inter', size: 10, weight: 800, letterSpacing: -0.02 } },
  { id: 'editorial', name: 'Editorial', text: { font: 'Playfair Display', size: 11, weight: 700, italic: true } },
  { id: 'lower-third', name: 'Lower third', text: { font: 'Instrument Sans', size: 5, weight: 600, background: '#14171ce0', align: 'left' }, y: 0.36 },
  { id: 'handwritten', name: 'Handwritten', text: { font: 'Caveat', size: 13, weight: 700 } },
  { id: 'terminal', name: 'Terminal', text: { font: 'Space Mono', size: 5, weight: 700, color: '#b9f6ca', background: '#0b0f0ce6', align: 'left' } },
  { id: 'caption', name: 'Caption', words: 5, text: { font: 'Poppins', size: 6, weight: 800, strokeWidth: 14, highlight: '#ffd84a', maxWidth: 0.8 }, y: 0.34 },
  { id: 'caption-marker', name: 'Marker', words: 4, text: { font: 'Poppins', size: 6, weight: 800, strokeWidth: 10, highlight: '#2f6bff', spoken: 'box', maxWidth: 0.8 }, y: 0.34 },
  { id: 'caption-pop', name: 'Pop', words: 3, text: { font: 'Montserrat', size: 7.6, weight: 900, uppercase: true, strokeWidth: 16, highlight: '#4be37a', spoken: 'grow', maxWidth: 0.84 }, y: 0.32 },
  { id: 'caption-lyrics', name: 'Lyrics', words: 6, text: { font: 'Montserrat', size: 6.6, weight: 800, color: '#ffffff80', highlight: '#ffffff', spoken: 'fill', shadow: true, maxWidth: 0.8 }, y: 0.32 },
  { id: 'caption-build', name: 'Build up', words: 5, text: { font: 'Poppins', size: 6.4, weight: 800, strokeWidth: 12, highlight: '#ffffff', spoken: 'appear', maxWidth: 0.8 }, y: 0.34 },
  { id: 'caption-one', name: 'One word', words: 1, text: { font: 'Anton', size: 15, weight: 400, uppercase: true, strokeWidth: 8, letterSpacing: 0.01 }, y: 0 },
  { id: 'caption-box', name: 'Boxed', words: 7, text: { font: 'Poppins', size: 4.8, weight: 500, background: '#000000b8', maxWidth: 0.8 }, y: 0.36 },
  { id: 'caption-film', name: 'Film', words: 9, text: { font: 'Instrument Sans', size: 4.8, weight: 600, shadow: true, maxWidth: 0.74 }, y: 0.39 },
];
export const CAPTION_STYLES = TEXT_STYLES.filter(s => s.words);
