import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { paths, Sandbox } from './helpers.ts';

for (const backend of ['tsgo', 'typescript-language-server']) {
  describe(`disk changes with ${backend}`, () => {
    let box: Sandbox;
    const refs = (symbol: string) => paths(box.json(['refs', symbol]));
    before(() => {
      box = new Sandbox({ LSP_NAV_BACKEND: backend });
      refs('OrderValidator.validate'); // Warm.
    });
    after(() => box.close());

    test('sees an edited file without a restart', () => {
      const { pid } = box.json(['status']).daemons[0];
      const before = refs('orderTotal').length;
      box.replace('src/app/preview.ts', 'export function', "import { orderTotal } from '@shop/orders';\nexport const total = orderTotal;\nexport function");
      assert.equal(refs('orderTotal').length, before + 2);
      assert.equal(box.json(['def', 'total']).results[0].path, 'src/app/preview.ts');
      assert.equal(box.json(['status']).daemons[0].pid, pid);
    });

    test('sees a renamed symbol and forgets the old one', () => {
      box.replace('src/shipping/post-carrier.ts', 'PostCarrier', 'ParcelCarrier');
      assert.equal(box.json(['def', 'ParcelCarrier']).total, 1);
      assert.equal(box.json(['def', 'PostCarrier']).error, 'no symbol named PostCarrier');
      box.replace('src/shipping/post-carrier.ts', 'ParcelCarrier', 'PostCarrier');
    });

    test('sees a created file, then its deletion', () => {
      const file = 'src/payments/gift-processor.ts';
      const source = box.read('src/payments/invoice-processor.ts').replace('InvoiceProcessor', 'GiftProcessor');
      box.write(file, source);
      assert.ok(paths(box.json(['impls', 'PaymentProcessor'])).includes(file));
      box.remove(file);
      assert.ok(!paths(box.json(['impls', 'PaymentProcessor'])).includes(file));
      box.write(file, source);
      assert.ok(paths(box.json(['impls', 'PaymentProcessor'])).includes(file));
      box.remove(file);
    });

    test('an edit that shifts lines never yields stale positions', () => {
      box.write('src/orders/place-order.ts', `// one\n// two\n${box.read('src/orders/place-order.ts')}`);
      const hits = box.json(['refs', 'OrderValidator.validate']).results;
      const hit = hits.find((item: any) => item.path === 'src/orders/place-order.ts');
      const line = box.read(hit.path).split('\n')[hit.line - 1];
      assert.equal(line.slice(hit.col - 1, hit.col + 7), 'validate');
    });

    test('a tsconfig change is honored', () => {
      box.replace('tsconfig.json', '"include": ["src"]', '"include": ["src"], "exclude": ["src/app"]');
      assert.equal(box.json(['check', 'src/orders/total.ts']).total, 0);
      assert.ok(refs('OrderValidator.validate').includes('src/orders/place-order.ts'));
    });
  });
}

describe('worktrees', () => {
  let box: Sandbox;
  let other: string;
  before(() => {
    box = new Sandbox();
    other = path.join(box.dir, 'worktree-b');
    box.git('init', '-q');
    box.git('add', '-A');
    box.git('commit', '-qm', 'fixture');
    box.git('worktree', 'add', '-q', '-b', 'b', other);
  });
  after(() => box.close());

  test('two worktrees get separate daemons and never share paths or edits', () => {
    box.write('src/orders/only-here.ts', "import { orderTotal } from './total.ts';\nexport const a = orderTotal;\n");
    const inA = box.json(['refs', 'orderTotal']);
    const inB = box.json(['refs', 'orderTotal'], other);
    assert.equal(inA.root, box.root);
    assert.equal(inB.root, other);
    assert.equal(inA.total, inB.total + 2);
    assert.ok(!paths(inB).includes('src/orders/only-here.ts'));
    for (const answer of [inA, inB]) for (const file of paths(answer)) assert.ok(!path.isAbsolute(file) && !file.startsWith('..'));

    const { daemons } = box.json(['status']);
    assert.equal(new Set(daemons.map((item: any) => item.pid)).size, 2);
    assert.equal(fs.readdirSync(box.env.LSP_NAV_STATE_DIR!).filter((name) => name.endsWith('.sock')).length, 2);
  });

  test('a worktree nested inside the repository stays invisible to it', () => {
    const nested = path.join(box.root, 'trees/c');
    box.git('worktree', 'add', '-q', '-b', 'c', nested);
    assert.ok(paths(box.json(['refs', 'orderTotal'])).every((file) => !file.startsWith('trees/')));
    assert.equal(box.json(['refs', 'orderTotal'], path.join(nested, 'src')).root, nested);
  });

  test('switching branches in place refreshes answers', () => {
    box.git('checkout', '-q', '-b', 'renamed');
    box.replace('src/orders/total.ts', 'orderTotal', 'grandTotal');
    box.git('commit', '-qam', 'rename');
    assert.equal(box.json(['def', 'grandTotal']).total, 1);
    box.git('checkout', '-q', '-');
    assert.equal(box.json(['def', 'orderTotal']).total, 1);
    assert.ok(box.json(['def', 'grandTotal']).error);
  });
});

describe('daemon lifecycle', () => {
  let box: Sandbox;
  before(() => (box = new Sandbox({ LSP_NAV_IDLE_MS: '1500' })));
  after(() => box.close());
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  test('simultaneous first calls end with one daemon and correct answers', async () => {
    const bin = new URL('../bin/lsp-nav', import.meta.url).pathname;
    const runs = Array.from({ length: 5 }, () => {
      const child = spawn(bin, ['refs', 'orderTotal', '--json'], { cwd: box.root, env: box.env });
      let output = '';
      child.stdout.on('data', (chunk) => (output += chunk));
      return new Promise<number>((resolve) => child.on('close', () => resolve(JSON.parse(output).total)));
    });
    assert.deepEqual(new Set(await Promise.all(runs)), new Set([3]));
    await sleep(100);
    assert.equal(box.daemonProcesses().length, 1);
  });

  test('stop returns promptly', () => {
    box.json(['def', 'Money']);
    const started = Date.now();
    box.run(['stop']);
    assert.ok(Date.now() - started < 3000);
  });

  test('status reports the daemon, and stop ends it and its server', () => {
    box.json(['def', 'Money']);
    const [daemon] = box.json(['status']).daemons;
    assert.equal(daemon.root, box.root);
    assert.match(daemon.backend, /^tsgo 7/);
    assert.ok(daemon.rssMb > 10 && daemon.files === 43);
    assert.deepEqual(box.json(['stop']).stopped, [daemon.pid]);
    for (const pid of [daemon.pid, daemon.serverPid]) assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
    assert.deepEqual(box.json(['status']).daemons, []);
    assert.equal(box.run(['stop']).stdout, 'no daemon running\n');
  });

  test('a crashed daemon is replaced on the next call', async () => {
    box.json(['def', 'Money']);
    const [{ pid, serverPid }] = box.json(['status']).daemons;
    process.kill(pid, 'SIGKILL');
    await sleep(300);
    assert.throws(() => process.kill(serverPid, 0), { code: 'ESRCH' }, 'the server must not outlive its daemon');
    assert.equal(box.json(['def', 'Money']).total, 1);
  });

  test('a crashed language server is restarted', async () => {
    box.json(['def', 'Money']);
    process.kill(box.json(['status']).daemons[0].serverPid, 'SIGKILL');
    await sleep(50);
    assert.equal(box.json(['def', 'Money']).total, 1);
  });

  test('asking for another backend replaces the daemon', () => {
    box.json(['def', 'Money']);
    assert.equal(box.json(['def', 'Money', '--backend', 'typescript-language-server']).backend, 'typescript-language-server');
    assert.equal(box.json(['status']).daemons.length, 1);
    box.run(['stop']);
  });

  test('an idle daemon exits by itself', async () => {
    box.json(['def', 'Money']);
    assert.equal(box.daemonProcesses().length, 1);
    await sleep(2500);
    assert.equal(box.daemonProcesses().length, 0);
    assert.deepEqual(fs.readdirSync(box.env.LSP_NAV_STATE_DIR!), []);
  });
});
