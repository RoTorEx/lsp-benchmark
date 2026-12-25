// Where daemons live and which directory a query belongs to.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MAX_SOCKET_PATH = 100; // macOS allows 104 bytes including the terminator.

export function stateDir(): string {
  const preferred = process.env.LSP_NAV_STATE_DIR ?? path.join(os.homedir(), '.cache', 'lsp-nav');
  const fits = Buffer.byteLength(path.join(preferred, `${'0'.repeat(16)}.sock`)) <= MAX_SOCKET_PATH;
  const dir = fits ? preferred : `/tmp/lsp-nav-${process.getuid?.() ?? 0}`;
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const info = fs.lstatSync(dir);
  if (!info.isDirectory() || info.uid !== process.getuid?.())
    throw new Error(`refusing to use ${dir}: it is not a directory owned by this user`);
  return dir;
}

/** The realpath keys the daemon, so two worktrees never share one. */
export function daemonFiles(root: string): { socket: string; info: string; log: string } {
  const base = path.join(stateDir(), createHash('sha256').update(root).digest('hex').slice(0, 16));
  return { socket: `${base}.sock`, info: `${base}.json`, log: `${base}.log` };
}

/** Nearest repository or worktree root, else nearest tsconfig, else the start directory. */
export function findRoot(start: string): string {
  for (const marker of ['.git', 'tsconfig.json']) {
    for (let dir = start; ; dir = path.dirname(dir)) {
      if (fs.existsSync(path.join(dir, marker))) return dir;
      if (dir === path.dirname(dir)) break;
    }
  }
  return start;
}
