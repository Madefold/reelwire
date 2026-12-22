import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { start } from './lib.mjs';

const OUT = process.env.OUT ?? '/tmp/reelwire-workflow';
mkdirSync(OUT, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), 'reelwire-wf-'));

// Generate a real 10s 1280x720 H.264+AAC clip with 2 loud segments and a 2.5s silent gap in the middle (3.0s..5.5s)
const srcVideo = join(tmp, 'talk.mp4');
execFileSync('ffmpeg', [
  '-y', '-v', 'error',
  '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30:duration=10',
  '-f', 'lavfi', '-i', "aevalsrc='if(between(t,3.0,5.5),0,0.45*sin(2*PI*330*t)*(1+0.3*sin(2*PI*3*t)))':s=48000:d=10",
  '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast', '-crf', '24',
  '-c:a', 'aac', '-b:a', '128k',
  srcVideo,
]);

const x = await start({ port: 4797 });
const transport = new StdioClientTransport({
  command: process.execPath,
  args: ['dist/bridge/cli.js', 'mcp'],
  env: { ...process.env, REELWIRE_PORT: '4797', REELWIRE_HOME: x.home, REELWIRE_NO_OPEN: '1' },
});
const client = new Client({ name: 'workflow-agent', version: '1.0.0' });

try {
  await client.connect(transport);
  const call = (name, args = {}) => client.callTool({ name, arguments: args });
  const textOf = r => r.content.filter(c => c.type === 'text').map(c => c.text).join('\n');

  // 1. Import real video + logo
  const imp = await call('import_media', { paths: [srcVideo, resolve(process.env.REELWIRE_TEST_MEDIA ?? 'e2e/media', 'logo.png')] });
  assert.ok(!imp.isError, textOf(imp));
  const ids = [...textOf(imp).matchAll(/^\[(m[^\]]+)\]/gm)].map(m => m[1]);
  assert.equal(ids.length, 2, textOf(imp));
  const [vidId, logoId] = ids;

  // 2. Place clip on main track
  const place = await call('edit', {
    label: 'Place source video',
    ops: [
      { op: 'setProject', name: 'Creator Workflow Demo', width: 1280, height: 720, fps: 30 },
      { op: 'addClip', id: 'main1', media: vidId, at: 0 },
    ],
  });
  assert.ok(!place.isError, textOf(place));

  // 3. Listen to find silent gap (3.0..5.5s)
  const heard = await call('listen', { from: 0, to: 10, min_silence: 0.8 });
  assert.ok(!heard.isError, textOf(heard));
  const silentMatches = [...textOf(heard).matchAll(/\[([\d.]+),\s*([\d.]+)\]/g)].map(m => [Number(m[1]), Number(m[2])]);
  console.log('Detected silences:', silentMatches);
  assert.ok(silentMatches.length >= 1, `Expected silent range, got: ${textOf(heard)}`);
  const [sStart, sEnd] = silentMatches[0];
  assert.ok(sStart >= 2.8 && sStart <= 3.3 && sEnd >= 5.2 && sEnd <= 5.7, `Unexpected range: ${sStart}-${sEnd}`);

  // 4. Cut the silence (keeping 0.1s breathing room), add title, lower third, PiP logo, captions, transition, keyframe
  const cutA = +(sStart + 0.1).toFixed(2);
  const cutB = +(sEnd - 0.1).toFixed(2);
  const fx = await call('create_effect', {
    kind: 'effect',
    id: 'cinema-warm',
    name: 'Cinema warm',
    description: 'Gentle warm contrast and subtle edge lift.',
    params: [{ name: 'amount', type: 'number', default: 0.5, min: 0, max: 1 }],
    glsl: 'vec4 effect(vec2 uv){ vec4 c = src(uv); vec3 w = c.rgb * vec3(1.06, 1.01, 0.92); w = (w - 0.5) * (1.0 + 0.18 * amount) + 0.5; float v = smoothstep(0.95, 0.35, length((uv - 0.5) * vec2(1.2, 1.0))); return vec4(mix(c.rgb, w * mix(0.85, 1.0, v), amount), c.a); }',
  });
  assert.ok(!fx.isError, textOf(fx));

  const editRes = await call('edit', {
    label: 'Cut silence and polish video',
    ops: [
      { op: 'cutRanges', ranges: [[cutA, cutB]] },
      { op: 'addClip', id: 'title', type: 'text', textStyle: 'title', text: { content: 'AUTO-EDITED' }, at: 0.2, duration: 2.2, animIn: { type: 'pop', duration: 0.35 }, animOut: { type: 'fade', duration: 0.3 } },
      { op: 'addClip', id: 'lt', type: 'text', textStyle: 'lower-third', text: { content: 'Silence removed automatically' }, at: 2.6, duration: 2.8, y: 0.32, x: -0.18 },
      { op: 'addClip', id: 'pip', media: logoId, at: 0.2, duration: 7.0, scale: 0.12, x: 0.4, y: -0.35, opacity: 0.9 },
      { op: 'setKeyframes', clip: 'pip', prop: 'opacity', keys: [{ t: 0, v: 0 }, { t: 0.5, v: 0.9 }, { t: 6.5, v: 0.9 }, { t: 7.0, v: 0 }] },
      { op: 'addCaptions', srt: '1\n00:00:00,200 --> 00:00:02,600\nFirst speaking segment\n\n2\n00:00:03,100 --> 00:00:06,800\nSecond segment right after the cut\n' },
      { op: 'addClip', id: 'adj', type: 'adjustment', at: 0, duration: 7.5 },
      { op: 'addEffect', clips: ['adj'], type: 'cinema-warm', params: { amount: 0.65 } },
    ],
  });
  assert.ok(!editRes.isError, textOf(editRes));

  // Verify cut shortened timeline (~7.7s instead of 10s)
  const proj = await call('get_project');
  console.log('Project summary:', textOf(proj).split('\n').slice(0, 8).join('\n'));
  const len = await x.p.evaluate(() => window.ed.length / window.ed.project.fps);
  assert.ok(len >= 7.3 && len <= 8.2, `Expected cut length ~7.7s, got ${len}`);

  // 5. Capture agent contact sheet with `look` and save it for visual inspection
  const look = await call('look', { times: [0.5, 2.0, 3.0, 4.0, 5.5, 6.8] });
  assert.ok(!look.isError, textOf(look));
  const img = look.content.find(c => c.type === 'image');
  writeFileSync(join(OUT, 'agent-look-sheet.jpg'), Buffer.from(img.data, 'base64'));

  // 6. Select main clip and capture editor screenshot to verify `.clip.selected .clip-name` fix!
  await x.p.evaluate(() => {
    const first = window.ed.project.tracks.find(t => t.id === window.ed.mainId).clips[0];
    window.ed.select([first.id], true);
    window.ed.seek(18);
    window.ed.set({ lib: 'effects' });
  });
  await x.p.waitForTimeout(700);
  await x.p.screenshot({ path: join(OUT, 'editor-after-workflow.png') });

  // 7. Test Import pack button in Effects tab with a real JSON extension pack
  const packPath = join(tmp, 'test-pack.json');
  writeFileSync(packPath, JSON.stringify([{
    kind: 'effect',
    id: 'cool-duotone',
    name: 'Cool duotone',
    description: 'Deep teal shadows and icy highlights.',
    params: [{ name: 'amount', type: 'number', default: 0.5, min: 0, max: 1 }],
    glsl: 'vec4 effect(vec2 uv){ vec4 c = src(uv); float l = dot(c.rgb, vec3(0.299,0.587,0.114)); return vec4(mix(c.rgb, mix(vec3(0.05,0.18,0.28), vec3(0.85,0.96,1.0), l), amount), c.a); }',
  }]));
  const [chooser] = await Promise.all([
    x.p.waitForEvent('filechooser'),
    x.p.getByRole('button', { name: 'Import pack' }).click(),
  ]);
  await chooser.setFiles(packPath);
  await x.p.waitForFunction(() => window.ed.project.extensions.some(e => e.id === 'cool-duotone'), undefined, { timeout: 10000 });
  console.log('  ok  Import pack loaded and compiled custom shader');

  // 8. Export finished MP4 and verify with ffprobe + extract 1 frame
  const finalMp4 = join(OUT, 'final-demo.mp4');
  const exp = await call('export_video', { path: finalMp4, quality: 'good', overwrite: true });
  assert.ok(!exp.isError, textOf(exp));
  assert.ok(existsSync(finalMp4) && statSync(finalMp4).size > 50000);
  const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', finalMp4], { encoding: 'utf8' }));
  const v = probe.streams.find(s => s.codec_type === 'video');
  const a = probe.streams.find(s => s.codec_type === 'audio');
  assert.equal(v.codec_name, 'h264');
  assert.equal(a.codec_name, 'aac');
  assert.ok(Number(probe.format.duration) >= 7.0 && Number(probe.format.duration) <= 8.5, `dur ${probe.format.duration}`);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', '1.0', '-i', finalMp4, '-frames:v', '1', join(OUT, 'final-frame.png')]);
  console.log('Export verified:', { bytes: statSync(finalMp4).size, duration: probe.format.duration, video: v.codec_name, audio: a.codec_name });

  assert.deepEqual(x.errors, [], `Browser errors: ${JSON.stringify(x.errors)}`);
  console.log('REAL WORKFLOW END-TO-END PASSED');
} finally {
  await client.close().catch(() => {});
  await x.close();
  rmSync(tmp, { recursive: true, force: true });
}
