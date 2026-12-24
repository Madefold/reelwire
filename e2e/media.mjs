// Makes the videos, pictures and sounds the browser checks use, so nothing large is kept in the repository.
// Usage: node e2e/media.mjs [--force]. Needs ffmpeg 6 or newer; files that exist are left alone.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { interview } from './interview.mjs';

export const MEDIA = process.env.REELWIRE_TEST_MEDIA ?? 'e2e/media';
const force = process.argv.includes('--force'), ff = args => new Promise((ok, no) => { const p = spawn('ffmpeg', ['-y', '-v', 'error', ...args], { stdio: ['ignore', 'inherit', 'inherit'] }); p.on('error', no); p.on('close', c => c ? no(new Error(`ffmpeg stopped with code ${c}: ${args.join(' ')}`)) : ok()); });
const lavfi = s => ['-f', 'lavfi', '-i', s], h264 = ['-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p'], aac = ['-c:a', 'aac', '-b:a', '128k'];

// Lines with pauses, filler words and a sentence said twice, the way a first take sounds.
const LINES = [['Hello and welcome back.', 1.3], ['Um, today I want to show you, uh, how to cut a video.', 1.2], ['Today I want to show you how to cut a video.', 1.6], ['First you open the editor.', 0.9], ['Then you drop your clip on the timeline.', 1.4], ['That is all you need to know.', 0.6]];

/** The lines above, spoken by the computer, as inputs and a filter that ends in [a]. Input 0 is free. */
const spoken = (volume = 1.6) => ({ inputs: LINES.flatMap(([say]) => lavfi(`flite=voice=slt:text='${say.replace(/[,']/g, m => '\\' + m)}'`)), chain: LINES.map(([, rest], i) => `[${i + 1}:a]aresample=48000,apad=pad_dur=${rest}[s${i}]`).join(';') + ';' + LINES.map((_, i) => `[s${i}]`).join('') + `concat=n=${LINES.length}:v=0:a=1,volume=${volume}[a]` });

const FILES = {
  'clip60.mp4': f => ff([...lavfi('testsrc2=size=1920x1080:rate=30:duration=60'), ...lavfi("aevalsrc='0.3*sin(2*PI*(220+110*floor(mod(t,4)))*t)*(0.6+0.4*sin(2*PI*t))|0.3*sin(2*PI*(330+110*floor(mod(t,4)))*t)':d=60:s=48000"), ...h264, '-b:v', '8M', ...aac, '-shortest', f]),
  'rot90.mp4': async f => { const flat = f + '.flat.mp4'; await ff([...lavfi('testsrc2=size=1280x720:rate=30:duration=5'), ...lavfi('sine=frequency=500:duration=5'), ...h264, ...aac, flat]); await ff(['-display_rotation:v:0', '90', '-i', flat, '-c', 'copy', f]); rmSync(flat); },
  'logo.png': f => ff([...lavfi('color=c=orange:s=512x512:d=1,format=rgba'), '-vf', "geq=r='255*X/W':g='140':b='255*Y/H':a='if(lt(hypot(X-W/2,Y-H/2),W*0.45),255,0)'", '-frames:v', '1', f]),
  'wide.png': f => ff([...lavfi('gradients=s=9000x5000:c0=navy:c1=orange:x0=0:y0=0:x1=9000:y1=5000:d=1'), '-frames:v', '1', f]),
  // Red, green and blue for half a second each. The second one can be seen through.
  'signal.gif': f => ff([...['red', 'lime', 'blue'].flatMap(c => lavfi(`color=${c}:s=160x90:r=10:d=0.5`)), '-filter_complex', '[0][1][2]concat=n=3', f]),
  'glass.png': f => ff([...['red', 'lime', 'blue'].flatMap(c => lavfi(`color=${c}@0.5:s=160x90:r=10:d=0.5,format=rgba`)), '-filter_complex', '[0][1][2]concat=n=3', '-plays', '0', '-f', 'apng', f]),
  'tone441.mp3': f => ff([...lavfi('sine=frequency=440:duration=6:sample_rate=44100'), '-ac', '2', '-b:a', '128k', f]),
  'right.wav': f => ff([...lavfi("aevalsrc='0|0.5*sin(2*PI*330*t)':d=3:s=48000"), f]),
  'beat.wav': f => ff([...lavfi("aevalsrc='0.8*sin(2*PI*(60+90*exp(-40*mod(t,0.5)))*t)*exp(-14*mod(t,0.5))|0.8*sin(2*PI*(60+90*exp(-40*mod(t,0.5)))*t)*exp(-14*mod(t,0.5))':d=12:s=48000"), f]),
  'uhd.mp4': f => ff([...lavfi('testsrc2=size=3840x2160:rate=30:duration=4'), ...lavfi('sine=frequency=300:duration=4'), ...h264, '-b:v', '20M', ...aac, f]),
  // Formats browsers cannot read by themselves.
  'prores.mov': f => ff([...lavfi('testsrc2=size=1280x720:rate=30:duration=2'), ...lavfi('sine=frequency=600:duration=2'), '-c:v', 'prores_ks', '-profile:v', '3', '-pix_fmt', 'yuv422p10le', '-c:a', 'pcm_s16le', f]),
  'dolby.mkv': f => ff([...lavfi('testsrc2=size=640x360:rate=30:duration=2'), ...lavfi('sine=frequency=700:duration=2'), ...h264, '-c:a', 'ac3', '-ac', '2', '-b:a', '192k', f]),
  'dts.mkv': f => ff([...lavfi('testsrc2=size=640x360:rate=30:duration=2'), ...lavfi('sine=frequency=700:duration=2'), ...h264, '-c:a', 'dca', '-strict', '-2', '-ac', '2', f]),
  'dts.mka': f => ff([...lavfi('sine=frequency=700:duration=2'), '-c:a', 'dca', '-strict', '-2', '-ac', '2', f]),
  'interview.mp4': interview,
  'talk.mp4': async f => {
    const { inputs, chain } = spoken(); await ff([...lavfi('testsrc2=size=1280x720:rate=30:duration=26'), ...inputs, '-filter_complex', chain, '-map', '0:v', '-map', '[a]', ...h264, ...aac, '-shortest', f]);
  },
  // The same voice far too soft, and in a noisy room.
  'soft.wav': f => { const { inputs, chain } = spoken(0.2); return ff([...lavfi('anullsrc=d=1'), ...inputs, '-filter_complex', chain, '-map', '[a]', f]); },
  'noisy.wav': f => { const { inputs, chain } = spoken(1); return ff([...lavfi('anoisesrc=color=pink:amplitude=0.09:sample_rate=48000:seed=7:duration=40'), ...inputs, '-filter_complex', `${chain};[a][0:a]amix=inputs=2:duration=first:normalize=0[b]`, '-map', '[b]', f]); },
  // Music that is always equally loud, and a low tone in which every bad cut can be heard.
  'pad.wav': f => ff([...lavfi("aevalsrc='0.1*sin(2*PI*220*t)+0.08*sin(2*PI*277.2*t)|0.1*sin(2*PI*220*t)+0.08*sin(2*PI*329.6*t)':d=32:s=48000"), f]),
  'low.wav': f => ff([...lavfi('sine=frequency=97:duration=10:sample_rate=48000'), '-af', 'volume=12dB', '-ac', '2', f]),
};

/** Makes what is missing, a few at a time. */
export async function media() {
  mkdirSync(MEDIA, { recursive: true }); const todo = Object.entries(FILES).filter(([n]) => force || !existsSync(join(MEDIA, n)));
  await Promise.all([0, 1, 2].map(async () => { for (let next; (next = todo.shift());) { const [name, make] = next, out = join(MEDIA, name); try { await make(out); console.log(`made ${out}`); } catch (e) { rmSync(out, { force: true }); throw e; } } })); return MEDIA;
}
if (import.meta.url === `file://${process.argv[1]}`) await media();
