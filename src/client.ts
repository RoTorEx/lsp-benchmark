// Talks to daemons: starts them on demand, lists them and stops them.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { daemonFiles, stateDir } from './paths.ts';
import type { Query } from './queries.ts';
import { VERSION } from './version.ts';

const DAEMON = fileURLToPath(new URL('./daemon.ts', import.meta.url));
const START_TIMEOUT_MS = 10_000;
const STOP_TIMEOUT_MS = 6_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function send(socketPath: string, request: object): Promise<any> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(socketPath);
    let output = '';
    socket.setEncoding('utf8');
    socket.on('connect', () => socket.write(`${JSON.stringify(request)}\n`));
    socket.on('data', (chunk) => (output += chunk));
    socket.on('error', reject);
    socket.on('close', () => {
      if (output.endsWith('\n')) resolve(JSON.parse(output));
      else reject(new Error('the daemon closed the connection without answering'));
    });
  });
}

const notRunning = (error: any) => ['ENOENT', 'ECONNREFUSED'].includes(error?.code);

async function start(root: string, backend?: string): Promise<void> {
  const files = daemonFiles(root);
  const log = fs.openSync(files.log, 'w', 0o600);
  const args = ['--disable-warning=ExperimentalWarning', DAEMON, root, backend ?? ''];
  const child = spawn(process.execPath, args, { cwd: root, detached: true, stdio: ['ignore', log, log] });
  fs.closeSync(log);
  let exited = false;
  child.on('exit', () => (exited = true));
  child.unref();
  for (const deadline = Date.now() + START_TIMEOUT_MS; Date.now() < deadline; await sleep(10)) {
    const ready = await new Promise<boolean>((resolve) => {
      const probe = net.connect(files.socket);
      probe.on('connect', () => (probe.destroy(), resolve(true)));
      probe.on('error', () => resolve(false));
    });
    if (ready) return;
    if (exited) break;
  }
  const reason = fs.readFileSync(files.log, 'utf8').trim().split('\n').find((line) => /error/i.test(line));
  throw new Error(`the daemon did not start: ${reason ?? `see ${files.log}`}`);
}

export async function query(root: string, request: Query, backend?: string): Promise<any> {
  const message = { type: 'query', version: VERSION, backend, query: request };
  const { socket } = daemonFiles(root);
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await send(socket, message);
      if (!response.restart) return response;
      await stop(root);
    } catch (error) {
      if (!notRunning(error) || attempt > 2) throw error;
    }
    await start(root, backend);
  }
}

/** Roots with a recorded daemon, whether or not it still answers. */
export function knownRoots(): string[] {
  const dir = stateDir();
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .map((name) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')).root);
}

export async function status(root: string): Promise<any | undefined> {
  try {
    return (await send(daemonFiles(root).socket, { type: 'status' })).status;
  } catch (error) {
    if (notRunning(error)) return undefined;
    throw error;
  }
}

function isDaemon(pid: number, root: string): boolean {
  try {
    const command = execFileSync('ps', ['-ww', '-o', 'command=', '-p', String(pid)], { encoding: 'utf8' });
    return command.includes('daemon.ts') && command.includes(root);
  } catch {
    return false;
  }
}

/** Returns the stopped pid. Waits for exit, and kills a daemon that does not answer. */
export async function stop(root: string): Promise<number | undefined> {
  const files = daemonFiles(root);
  const info = fs.existsSync(files.info) ? JSON.parse(fs.readFileSync(files.info, 'utf8')) : undefined;
  const running = info && isDaemon(info.pid, root);
  if (running) {
    // Unreferenced, so a prompt answer does not leave the command waiting for the timer.
    const timeout = new Promise((resolve) => setTimeout(resolve, STOP_TIMEOUT_MS).unref());
    await Promise.race([send(files.socket, { type: 'stop' }).catch(() => {}), timeout]);
    const deadline = Date.now() + 1000;
    while (isDaemon(info.pid, root) && Date.now() < deadline) await sleep(10);
    if (isDaemon(info.pid, root)) process.kill(info.pid, 'SIGKILL');
  }
  if (!running || !isDaemon(info.pid, root))
    for (const file of [files.socket, files.info, files.log]) fs.rmSync(file, { force: true });
  return running ? info.pid : undefined;
}
