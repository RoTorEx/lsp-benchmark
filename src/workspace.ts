// Tracks source files on disk and reports what changed since the last query.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const SOURCE = /\.[cm]?[jt]sx?$/;
const CONFIG = /(^|\/)([jt]sconfig[^/]*\.json|package\.json)$/;
const SKIPPED_DIRS = new Set(['node_modules', 'dist', 'build', 'out', 'coverage']);
// Rewritten by every install, so they stand in for the contents of node_modules.
const INSTALL_MARKERS = ['node_modules/.package-lock.json', 'node_modules/.modules.yaml', 'node_modules/.yarn-integrity'];

export type SourceFile = { stamp: string; text: string };
export type Changes = { created: string[]; changed: string[]; deleted: string[]; configChanged: boolean };

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const wordPattern = (word: string, flags = '') =>
  new RegExp(`(?<![\\w$])${escapeRegExp(word)}(?![\\w$])`, flags);

export class Workspace {
  readonly root: string;
  /** Source files by root-relative path. */
  readonly files = new Map<string, SourceFile>();
  private configs = '';

  constructor(root: string) {
    this.root = root;
  }

  private async list(): Promise<string[]> {
    try {
      // Honors .gitignore and does not descend into nested repositories or worktrees.
      const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
      const { stdout } = await run('git', ['-C', this.root, 'ls-files', '-co', '--exclude-standard', '-z'], {
        env,
        maxBuffer: 1 << 28,
      });
      if (stdout) return [...new Set(stdout.split('\0'))].filter((file) => !file.split('/').includes('node_modules'));
    } catch {
      // Not a git repository: walk instead.
    }
    const found: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of fs.readdirSync(path.join(this.root, dir), { withFileTypes: true })) {
        const file = dir ? `${dir}/${entry.name}` : entry.name;
        if (entry.isFile()) found.push(file);
        else if (entry.isDirectory() && !entry.name.startsWith('.') && !SKIPPED_DIRS.has(entry.name)) {
          if (!fs.existsSync(path.join(this.root, file, '.git'))) walk(file);
        }
      }
    };
    walk('');
    return found;
  }

  private stamp(file: string): string | undefined {
    const info = fs.statSync(path.join(this.root, file), { throwIfNoEntry: false });
    return info?.isFile() ? `${info.mtimeMs}:${info.size}:${info.ino}` : undefined;
  }

  async sync(): Promise<Changes> {
    const changes: Changes = { created: [], changed: [], deleted: [], configChanged: false };
    const seen = new Set<string>();
    const configs: string[] = [];
    for (const file of await this.list()) {
      const isSource = SOURCE.test(file);
      if (!isSource && !CONFIG.test(file)) continue;
      const stamp = this.stamp(file);
      if (!stamp) continue; // Deleted but still in the git index.
      if (!isSource) {
        configs.push(`${file}=${stamp}`);
        continue;
      }
      seen.add(file);
      const known = this.files.get(file);
      if (known?.stamp === stamp) continue;
      let text: string;
      try {
        text = fs.readFileSync(path.join(this.root, file), 'utf8');
      } catch {
        seen.delete(file); // Removed between stat and read.
        continue;
      }
      this.files.set(file, { stamp, text });
      if (!known) changes.created.push(file);
      else if (known.text !== text) changes.changed.push(file);
    }
    for (const file of this.files.keys()) {
      if (seen.has(file)) continue;
      this.files.delete(file);
      changes.deleted.push(file);
    }
    for (const marker of INSTALL_MARKERS) configs.push(`${marker}=${this.stamp(marker)}`);
    const signature = configs.sort().join('\n');
    changes.configChanged = this.configs !== '' && signature !== this.configs;
    this.configs = signature;
    return changes;
  }

  /** Files whose text matches; the cheap superset that semantic queries refine. */
  matching(literal: string, pattern: RegExp): string[] {
    const found: string[] = [];
    for (const [file, { text }] of this.files) if (text.includes(literal) && pattern.test(text)) found.push(file);
    return found.sort();
  }
}
