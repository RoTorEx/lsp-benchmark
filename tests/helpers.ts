import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('..', import.meta.url));
const FIXTURE = path.join(REPO, 'tests/fixtures/di-commerce-ts');
export const VERSION: string = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8')).version;

export type Run = { status: number | null; stdout: string; stderr: string };

/** A private copy of the fixture and a private daemon directory. */
export class Sandbox {
  readonly dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ln-')));
  readonly root = path.join(this.dir, 'shop');
  readonly env: NodeJS.ProcessEnv;

  constructor(env: NodeJS.ProcessEnv = {}) {
    fs.cpSync(FIXTURE, this.root, { recursive: true });
    this.env = { ...process.env, LSP_NAV_STATE_DIR: path.join(this.dir, 's'), ...env };
  }

  run(args: string[], cwd = this.root): Run {
    return spawnSync(path.join(REPO, 'bin/lsp-nav'), args, { cwd, env: this.env, encoding: 'utf8', timeout: 60_000 });
  }

  json(args: string[], cwd = this.root): any {
    const { stdout, stderr } = this.run([...args, '--json'], cwd);
    if (!stdout) throw new Error(`no JSON from ${args.join(' ')}: ${stderr}`);
    return JSON.parse(stdout);
  }

  read = (file: string, root = this.root) => fs.readFileSync(path.join(root, file), 'utf8');
  write = (file: string, text: string, root = this.root) => fs.writeFileSync(path.join(root, file), text);
  replace = (file: string, from: string, to: string) => this.write(file, this.read(file).replace(from, to));
  remove = (file: string) => fs.rmSync(path.join(this.root, file));

  git(...args: string[]): void {
    const identity = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false'];
    execFileSync('git', [...identity, '-C', this.root, ...args], { stdio: 'pipe' });
  }

  daemonProcesses(): string[] {
    const rows = execFileSync('ps', ['-axww', '-o', 'pid=,command='], { encoding: 'utf8' }).split('\n');
    return rows.filter((row) => row.includes('daemon.ts') && row.includes(this.dir));
  }

  close(): void {
    this.run(['stop', '--all'], this.dir);
    const left = this.daemonProcesses();
    fs.rmSync(this.dir, { recursive: true, force: true });
    if (left.length) throw new Error(`daemons left running:\n${left.join('\n')}`);
  }
}

/** "file:line-text" pairs are stable to read and survive edits above them. */
export const places = (answer: any): string[] => answer.results.map((hit: any) => `${hit.path}  ${hit.text}`);
export const paths = (answer: any): string[] => answer.results.map((hit: any) => hit.path);
