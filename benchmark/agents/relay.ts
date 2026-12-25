// Runs a language server outside Serena's sandbox and passes its input and output through a socket.
// Apple's Swift server needs a helper service that macOS does not start inside sandbox-exec, whatever its rules say.
// The server of lsp-nav also runs outside the sandbox of its agent, so both tools get the same server in the same way.
//   node benchmark/agents/relay.ts <socket> <folder> <command> [arguments]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';

export function relay(socket: string, cwd: string, command: string, args: string[] = []): () => void {
  fs.rmSync(socket, { force: true });
  const running = new Set<ReturnType<typeof spawn>>();
  const server = net.createServer((connection) => {
    const child = spawn(command, args, { cwd, stdio: ['pipe', 'pipe', 'ignore'] });
    running.add(child);
    connection.pipe(child.stdin!).on('error', () => {});
    child.stdout!.pipe(connection);
    connection.on('error', () => {}).on('close', () => child.kill());
    child.on('exit', () => (running.delete(child), connection.destroy()));
  });
  server.listen(socket);
  return () => {
    server.close();
    for (const child of running) child.kill();
    fs.rmSync(socket, { force: true });
  };
}

if (import.meta.main) {
  const [socket, cwd, command, ...args] = process.argv.slice(2);
  const stop = relay(socket, cwd, command, args);
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => (stop(), process.exit(0)));
}
