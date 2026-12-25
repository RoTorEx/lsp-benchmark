// Minimal LSP client over stdio: framing, request/response matching, and the
// few server-to-client requests that TypeScript servers actually send.
import { spawn, type ChildProcess } from 'node:child_process';

type Pending = { resolve: (value: any) => void; reject: (error: Error) => void; method: string };

export type ServerCommand = { command: string; args: string[] };

export class LspClient {
  readonly child: ChildProcess;
  capabilities: any = {};
  exited = false;
  private buffer: Buffer = Buffer.alloc(0);
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private onLog: (line: string) => void;

  constructor(server: ServerCommand, cwd: string, onLog: (line: string) => void = () => {}) {
    this.onLog = onLog;
    this.child = spawn(server.command, server.args, { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
    this.child.stdout!.on('data', (chunk: Buffer) => this.receive(chunk));
    this.child.stderr!.on('data', (chunk: Buffer) => onLog(`server stderr: ${chunk.toString().trimEnd()}`));
    this.child.stdin!.on('error', () => {}); // The exit handler reports a dead server.
    this.child.on('error', (error) => this.fail(new Error(`language server failed to start: ${error.message}`)));
    this.child.on('exit', (code, signal) => this.fail(new Error(`language server exited (${signal ?? code})`)));
  }

  private fail(error: Error): void {
    this.exited = true;
    for (const { reject } of this.pending.values()) reject(error);
    this.pending.clear();
  }

  private receive(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    for (;;) {
      const headerEnd = this.buffer.indexOf('\r\n\r\n');
      if (headerEnd < 0) return;
      const length = Number(/content-length: *(\d+)/i.exec(this.buffer.toString('ascii', 0, headerEnd))?.[1]);
      if (!Number.isFinite(length)) return this.fail(new Error('malformed LSP header'));
      const end = headerEnd + 4 + length;
      if (this.buffer.length < end) return;
      const body = this.buffer.toString('utf8', headerEnd + 4, end);
      this.buffer = this.buffer.subarray(end);
      this.dispatch(JSON.parse(body));
    }
  }

  private dispatch(message: any): void {
    if (message.method && message.id !== undefined) {
      this.write({ jsonrpc: '2.0', id: message.id, result: this.answer(message) });
    } else if (message.method) {
      const isProblem = message.method === 'window/logMessage' && message.params?.type <= 2; // Error or warning.
      if (isProblem) this.onLog(`server: ${message.params.message}`);
    } else {
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      if (message.error) pending.reject(new Error(`${pending.method}: ${message.error.message}`));
      else pending.resolve(message.result);
    }
  }

  private answer(message: any): unknown {
    // Servers ask for one settings object per requested section.
    if (message.method === 'workspace/configuration') return message.params.items.map(() => null);
    return null;
  }

  private write(message: object): void {
    const body = JSON.stringify(message);
    this.child.stdin!.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
  }

  notify(method: string, params: unknown): void {
    if (!this.exited) this.write({ jsonrpc: '2.0', method, params });
  }

  request(method: string, params: unknown, timeoutMs = 120_000): Promise<any> {
    if (this.exited) return Promise.reject(new Error('language server is not running'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} timed out after ${timeoutMs} ms`));
      }, timeoutMs);
      this.pending.set(id, {
        method,
        resolve: (value) => (clearTimeout(timer), resolve(value)),
        reject: (error) => (clearTimeout(timer), reject(error)),
      });
      this.write({ jsonrpc: '2.0', id, method, params });
    });
  }

  async stop(): Promise<void> {
    if (this.exited) return;
    const gone = new Promise<void>((resolve) => this.child.once('exit', () => resolve()));
    await this.request('shutdown', undefined, 2000).catch(() => {});
    this.notify('exit', undefined);
    const killer = setTimeout(() => this.child.kill('SIGKILL'), 2000);
    await gone;
    clearTimeout(killer);
  }
}
