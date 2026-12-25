// Locate a TypeScript language server. TypeScript 7 is the native compiler
// formerly shipped as `tsgo`; it speaks LSP itself. Older installs go through
// typescript-language-server, which bridges LSP to tsserver.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { ServerCommand } from './lsp.ts';

export type BackendName = 'tsgo' | 'typescript-language-server';
export type Backend = ServerCommand & { name: BackendName; version: string; initializationOptions: object };

const require = createRequire(import.meta.url);

function packageDir(name: string): string | undefined {
  try {
    return path.dirname(require.resolve(`${name}/package.json`));
  } catch {
    return undefined;
  }
}

const versionOf = (dir: string): string => require(path.join(dir, 'package.json')).version;

function onPath(command: string): string | undefined {
  try {
    return execFileSync('/usr/bin/which', [command], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return undefined;
  }
}

function native(): Backend | undefined {
  const options = { name: 'tsgo' as const, args: ['--lsp', '--stdio'], initializationOptions: {} };
  const dir = packageDir('typescript');
  if (dir && Number(versionOf(dir).split('.')[0]) >= 7) {
    // Run the platform executable directly; the bin/tsc launcher adds a Node process.
    const platform = packageDir(`@typescript/typescript-${process.platform}-${process.arch}`);
    if (platform) return { ...options, version: versionOf(dir), command: path.join(platform, 'lib', 'tsc') };
  }
  const tsgo = onPath('tsgo');
  return tsgo ? { ...options, version: 'PATH', command: tsgo } : undefined;
}

function bridge(): Backend | undefined {
  const server = packageDir('typescript-language-server');
  const typescript = packageDir('typescript-5');
  if (!server || !typescript) return undefined;
  return {
    name: 'typescript-language-server',
    version: `${versionOf(server)} (tsserver ${versionOf(typescript)})`,
    command: process.execPath,
    args: [path.join(server, 'lib', 'cli.mjs'), '--stdio'],
    // The syntax-only server answers during project load with partial results.
    initializationOptions: { tsserver: { path: path.join(typescript, 'lib', 'tsserver.js'), useSyntaxServer: 'never' } },
  };
}

export function selectBackend(wanted?: string): Backend {
  if (wanted && wanted !== 'tsgo' && wanted !== 'typescript-language-server')
    throw new Error(`unknown backend "${wanted}" (use tsgo or typescript-language-server)`);
  const backend = wanted === 'tsgo' ? native() : wanted ? bridge() : (native() ?? bridge());
  if (!backend) throw new Error('no TypeScript language server found; run `npm install` in the lsp-nav directory');
  return backend;
}
