// A language server kept in step with the files on disk, and with enough
// projects loaded that whole-workspace queries see the whole workspace.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Backend } from './backend.ts';
import { LspClient } from './lsp.ts';
import { wordPattern, Workspace } from './workspace.ts';

export type Position = { line: number; character: number };
export type Range = { start: Position; end: Position };
export type Location = { file: string; range: Range };
export type DocumentSymbol = {
  name: string;
  kind: number;
  range: Range;
  selectionRange: Range;
  children?: DocumentSymbol[];
};

const CREATED = 1;
const CHANGED = 2;
const DELETED = 3;
const INFERRED_PROJECT = '';

export class Session {
  readonly workspace: Workspace;
  readonly backend: Backend;
  readonly log: (line: string) => void;
  client: LspClient | undefined;
  private open = new Map<string, number>(); // file -> document version
  private projects = new Map<string, string>(); // file -> owning tsconfig
  private loaded = new Set<string>(); // tsconfigs kept alive by an open file

  constructor(root: string, backend: Backend, log: (line: string) => void) {
    this.workspace = new Workspace(root);
    this.backend = backend;
    this.log = log;
  }

  uri(file: string): string {
    return pathToFileURL(path.resolve(this.workspace.root, file)).href;
  }

  /** Root-relative when inside the workspace, absolute otherwise (such as lib.d.ts). */
  file(uri: string): string {
    const absolute = fileURLToPath(uri);
    const relative = path.relative(this.workspace.root, absolute);
    return relative.startsWith('..') || path.isAbsolute(relative) ? absolute : relative;
  }

  /** Bring the server up to date with the disk, starting or restarting it if needed. */
  async refresh(): Promise<void> {
    const changes = await this.workspace.sync();
    const { created, changed, deleted, configChanged } = changes;
    this.log(`sync: ${created.length} created, ${changed.length} changed, ${deleted.length} deleted`);
    if (configChanged) {
      this.log('project configuration or installed packages changed: restarting the language server');
      await this.stop();
    }
    if (!this.client || this.client.exited) return this.start();

    const events = [
      ...created.map((file) => ({ uri: this.uri(file), type: CREATED })),
      ...changed.map((file) => ({ uri: this.uri(file), type: CHANGED })),
      ...deleted.map((file) => ({ uri: this.uri(file), type: DELETED })),
    ];
    if (!events.length) return;
    for (const file of deleted) {
      if (!this.open.delete(file)) continue;
      this.client.notify('textDocument/didClose', { textDocument: { uri: this.uri(file) } });
    }
    this.client.notify('workspace/didChangeWatchedFiles', { changes: events });
    // A closed file may have been the one keeping its project loaded, and new
    // files may belong anywhere, so work out project membership again.
    if (created.length || deleted.length) {
      this.projects.clear();
      this.loaded.clear();
    }
    for (const file of changed) if (this.open.has(file)) this.sendText(file);
    if (this.backend.name !== 'tsgo') {
      // tsserver learns about closed files from its own, late, disk watcher.
      for (const file of [...created, ...changed]) this.openFile(file);
    }
  }

  private async start(): Promise<void> {
    const started = performance.now();
    this.open.clear();
    this.projects.clear();
    this.loaded.clear();
    const client = new LspClient(this.backend, this.workspace.root, this.log);
    const rootUri = pathToFileURL(this.workspace.root).href;
    await client.request('initialize', {
      processId: process.pid,
      rootUri,
      workspaceFolders: [{ uri: rootUri, name: path.basename(this.workspace.root) }],
      initializationOptions: this.backend.initializationOptions,
      capabilities: {
        general: { positionEncodings: ['utf-16'] },
        workspace: { configuration: true, didChangeWatchedFiles: { dynamicRegistration: true } },
        textDocument: {
          documentSymbol: { hierarchicalDocumentSymbolSupport: true },
          hover: { contentFormat: ['markdown'] },
          definition: { linkSupport: false },
          implementation: { linkSupport: false },
          diagnostic: {},
        },
      },
    });
    client.notify('initialized', {});
    this.client = client;
    this.log(`started ${this.backend.name} ${this.backend.version} in ${Math.round(performance.now() - started)} ms`);
  }

  async stop(): Promise<void> {
    await this.client?.stop();
    this.client = undefined;
  }

  text(file: string): string {
    const tracked = this.workspace.files.get(file);
    if (tracked) return tracked.text;
    return fs.readFileSync(path.resolve(this.workspace.root, file), 'utf8');
  }

  openFile(file: string): void {
    if (this.open.has(file)) return;
    this.open.set(file, 1);
    const languageId = /\.[cm]?js$/.test(file)
      ? 'javascript'
      : file.endsWith('.tsx')
        ? 'typescriptreact'
        : file.endsWith('.jsx')
          ? 'javascriptreact'
          : 'typescript';
    this.client!.notify('textDocument/didOpen', {
      textDocument: { uri: this.uri(file), languageId, version: 1, text: this.text(file) },
    });
  }

  private sendText(file: string): void {
    const version = this.open.get(file)! + 1;
    this.open.set(file, version);
    this.client!.notify('textDocument/didChange', {
      textDocument: { uri: this.uri(file), version },
      contentChanges: [{ text: this.text(file) }],
    });
  }

  /**
   * Servers only search projects that are already loaded, and silently return
   * a partial answer otherwise. Any file that can refer to `name` contains that
   * word, so load the project of every such file before a workspace-wide query.
   * Returns how many files it had to open.
   */
  async cover(name: string): Promise<number> {
    const started = performance.now();
    const candidates = this.workspace.matching(name, wordPattern(name));
    const before = this.open.size;
    for (const file of candidates) {
      if (this.open.has(file) && this.projects.has(file)) continue;
      const project = await this.projectOf(file);
      if (project !== INFERRED_PROJECT && this.loaded.has(project)) continue;
      this.loaded.add(project);
      this.openFile(file);
    }
    this.log(
      `coverage: ${candidates.length} files mention ${name}, opened ${this.open.size - before}, ` +
        `${this.loaded.size} projects, ${Math.round(performance.now() - started)} ms`,
    );
    return this.open.size - before;
  }

  private async projectOf(file: string): Promise<string> {
    // Only the native server can say which project owns a file it has not opened.
    if (this.backend.name !== 'tsgo') return INFERRED_PROJECT;
    let project = this.projects.get(file);
    if (project === undefined) {
      const info = await this.client!.request('custom/projectInfo', { textDocument: { uri: this.uri(file) } }).catch(
        () => undefined, // Not part of the LSP standard: without it, open every candidate.
      );
      project = info?.configFilePath ?? INFERRED_PROJECT;
      this.projects.set(file, project!);
    }
    return project!;
  }

  async locations(method: string, file: string, position: Position, extra: object = {}): Promise<Location[]> {
    this.openFile(file);
    const result = await this.client!.request(`textDocument/${method}`, {
      textDocument: { uri: this.uri(file) },
      position,
      ...extra,
    });
    const list: any[] = result ? (Array.isArray(result) ? result : [result]) : [];
    return list.map((item) => ({ file: this.file(item.uri), range: item.range }));
  }

  async symbols(file: string): Promise<DocumentSymbol[]> {
    this.openFile(file);
    return (await this.client!.request('textDocument/documentSymbol', { textDocument: { uri: this.uri(file) } })) ?? [];
  }
}
