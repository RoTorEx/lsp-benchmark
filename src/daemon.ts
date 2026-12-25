// One background process per workspace root. Speaks one JSON line per request
// over a private Unix socket and exits when idle, stopped or superseded.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import { selectBackend } from './backend.ts';
import { daemonFiles } from './paths.ts';
import { Queries, type Query } from './queries.ts';
import { QueryError } from './resolve.ts';
import { Session } from './session.ts';
import { VERSION } from './version.ts';

const root = process.argv[2];
const wantedBackend = process.argv[3] || undefined;
const files = daemonFiles(root);
const idleMs = Number(process.env.LSP_NAV_IDLE_MS) || 15 * 60_000;
const startedAt = Date.now();

let diagnostics: string[] = [];
const session = new Session(root, selectBackend(wantedBackend), (line) => {
  if (diagnostics.length < 200) diagnostics.push(line);
});
const queries = new Queries(session);
let idle: NodeJS.Timeout;
let ownInode = 0;
let stopping = false;

function memoryMb(): number {
  const rows = execFileSync('ps', ['-axo', 'pid=,ppid=,rss='], { encoding: 'utf8' })
    .trim()
    .split('\n')
    .map((row) => row.trim().split(/\s+/).map(Number));
  const family = new Set([process.pid]);
  for (let size = 0; size !== family.size; ) {
    size = family.size;
    for (const [pid, parent] of rows) if (family.has(parent)) family.add(pid);
  }
  return Math.round(rows.reduce((sum, [pid, , rss]) => sum + (family.has(pid) ? rss : 0), 0) / 1024);
}

const status = () => ({
  root,
  pid: process.pid,
  serverPid: session.client?.child.pid,
  version: VERSION,
  backend: `${session.backend.name} ${session.backend.version}`,
  files: session.workspace.files.size,
  rssMb: memoryMb(),
  uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
  idleTimeoutSeconds: idleMs / 1000,
});

const ownsSocket = () => fs.statSync(files.socket, { throwIfNoEntry: false })?.ino === ownInode;

async function shutdown(): Promise<void> {
  if (stopping) return;
  stopping = true;
  await session.stop().catch(() => {});
  if (ownsSocket()) for (const file of [files.socket, files.info, files.log]) fs.rmSync(file, { force: true });
  process.exit(0);
}

async function answer(request: { type: string; version: string; backend?: string; query: Query }): Promise<object> {
  if (request.type === 'status') return { ok: true, status: status() };
  // A daemon from another install or with another backend must not answer.
  if (request.version !== VERSION || (request.backend && request.backend !== session.backend.name))
    return { ok: false, restart: true };
  diagnostics = [`daemon pid ${process.pid}, backend ${session.backend.name} ${session.backend.version}, root ${root}`];
  const started = performance.now();
  try {
    await session.refresh();
    const result = await queries.run(request.query);
    diagnostics.push(`query took ${Math.round(performance.now() - started)} ms`);
    return { ok: true, backend: session.backend.name, answer: result, diagnostics };
  } catch (error) {
    const { message, code, candidates } = error as QueryError;
    return { ok: false, error: message, code: typeof code === 'number' ? code : 4, candidates, diagnostics };
  }
}

function touch(): void {
  clearTimeout(idle);
  idle = setTimeout(shutdown, idleMs);
}

let queue: Promise<unknown> = Promise.resolve();
const server = net.createServer((socket) => {
  let input = '';
  socket.setEncoding('utf8');
  socket.on('error', () => {}); // The caller went away; nothing to report to.
  socket.on('data', (chunk) => {
    input += chunk;
    if (!input.includes('\n')) return;
    const request = JSON.parse(input);
    if (request.type === 'stop') {
      session.stop().catch(() => {}).then(() => socket.end('{"ok":true}\n', () => void shutdown()));
      return;
    }
    // Queries share one server and one view of the disk, so run them in turn.
    queue = queue.then(async () => {
      clearTimeout(idle);
      const response = await answer(request);
      touch();
      socket.end(`${JSON.stringify(response)}\n`);
    });
  });
});

function listen(): void {
  server.listen(files.socket, () => {
    fs.chmodSync(files.socket, 0o600);
    ownInode = fs.statSync(files.socket).ino;
    fs.writeFileSync(files.info, JSON.stringify({ pid: process.pid, root }), { mode: 0o600 });
    touch();
    // Two simultaneous first calls can both start a daemon; the loser leaves.
    // The same check retires a daemon whose workspace has been deleted.
    setInterval(() => {
      if (!ownsSocket() || !fs.existsSync(root)) void shutdown();
    }, 2000).unref();
  });
}

server.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code !== 'EADDRINUSE') throw error;
  const probe = net.connect(files.socket);
  probe.on('connect', () => process.exit(0)); // Another daemon already serves this root.
  probe.on('error', () => {
    fs.rmSync(files.socket, { force: true }); // Left behind by a crash.
    listen();
  });
});
process.on('SIGTERM', () => void shutdown());
process.on('SIGINT', () => void shutdown());
listen();
