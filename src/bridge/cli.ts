import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PORT, VERSION, openBrowser, startHub, token } from './hub.ts';
import { serveMcp } from './mcp.ts';

const file = fileURLToPath(import.meta.url), web = resolve(join(dirname(file), '..', 'web')), cli = [process.execPath, file];
const args = process.argv.slice(2), at = args.indexOf('--site'); let site: string | undefined, page = '';
if (at >= 0) { const [, v = ''] = args.splice(at, 2); try { const u = new URL(v); if (u.protocol !== 'https:') throw 0; site = u.origin; page = u.href; } catch { console.error('--site needs the https:// address of a hosted Reelwire that you trust. It will be able to use Claude Code and Codex on this computer.'); process.exit(1); } }
const [cmd = 'start', ...rest] = args;
const HELP = `Reelwire ${VERSION}: a video editor in your browser that Claude Code and Codex can drive

  reelwire            open the editor
  reelwire --no-open  start without opening the browser
  reelwire --site URL let a hosted copy you trust connect to this computer
  reelwire mcp        the connection agents use (they start it themselves)

Connect an agent from the editor with one click, or by hand:
  claude mcp add --scope user reelwire -- ${cli.join(' ')} mcp
  codex mcp add reelwire -- ${cli.join(' ')} mcp

REELWIRE_PORT changes the port (now ${PORT}).`;

if (cmd === 'mcp') await serveMcp({ web, cli });
else if (cmd === 'start' || cmd === '--no-open') {
  const quiet = cmd === '--no-open' || rest.includes('--no-open');
  const serve = async () => { const hub = await startHub({ web, cli, by: 'app', site }), bye = () => { hub.close(); process.exit(0); }; process.on('SIGINT', bye); process.on('SIGTERM', bye); return hub; };
  const url = `http://localhost:${PORT}`, busy = (e: unknown) => (e as NodeJS.ErrnoException).code === 'EADDRINUSE';
  try { await serve(); console.log(`Reelwire is running at ${url}${site ? `\n${site} can connect to it too.` : ''}\nPress Ctrl+C to stop.`); if (!quiet) openBrowser(page || url); }
  catch (e) {
    if (!busy(e)) throw e;
    const other = await fetch(`${url}/health`).then(r => r.json() as Promise<{ app?: string; by?: string }>).catch(() => null);
    if (other?.app !== 'reelwire') { console.error(`Port ${PORT} is used by another program. Try: REELWIRE_PORT=${PORT + 1} reelwire`); process.exit(1); }
    // The running copy lets the site in for as long as this window is open.
    const share = (method: 'PUT' | 'DELETE') => fetch(`${url}/site?origin=${encodeURIComponent(site!)}`, { method, headers: { 'x-reelwire-token': token() } }).then(r => r.ok, () => false);
    if (site) {
      if (!(await share('PUT'))) { console.error('An older Reelwire is running. Close the Claude Code or Codex session that started it, then run this again.'); process.exit(1); }
      const leave = () => void share('DELETE').finally(() => process.exit(0)); process.once('SIGINT', leave); process.once('SIGTERM', leave);
    }
    if (!quiet) openBrowser(page || url);
    if (other.by === 'app' && !site) console.log(`Reelwire is already running at ${url}`);
    else {
      // Another process is serving the editor. When it ends, this window takes over, so the editor stays up.
      console.log(site ? `${site} can now connect to Reelwire on this computer. Press Ctrl+C to end that.` : `Reelwire is running at ${url}\nAn agent session started it. This window keeps it running after that session ends. Press Ctrl+C to stop.`);
      for (let i = 1; ; i++) { await new Promise(r => setTimeout(r, 250)); try { await serve(); break; } catch (x) { if (!busy(x)) throw x; if (site && i % 8 === 0) await share('PUT'); } }
    }
  }
} else { console.log(HELP); if (!['help', '--help', '-h'].includes(cmd)) process.exit(1); }
