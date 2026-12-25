import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { Sandbox, VERSION } from './helpers.ts';

describe('command-line contract', () => {
  let box: Sandbox;
  before(() => (box = new Sandbox()));
  after(() => box.close());

  test('-V and --version print the version', () => {
    for (const flag of ['-V', '--version']) assert.deepEqual([box.run([flag]).status, box.run([flag]).stdout], [0, `${VERSION}\n`]);
  });

  test('--help works for the root and each command; -h is an argument error', () => {
    assert.match(box.run(['--help']).stdout, /Commands:/);
    assert.match(box.run(['refs', '--help']).stdout, /--include-decl/);
    for (const args of [['-h'], ['refs', '-h']]) {
      const { status, stdout, stderr } = box.run(args);
      assert.deepEqual([status, stdout], [2, '']);
      assert.match(stderr, /Unknown option '-h'/);
    }
  });

  test('-v adds stderr diagnostics and leaves stdout and exit status alone', () => {
    const plain = box.run(['refs', 'Money.add', '--json']);
    for (const args of [['-v', 'refs', 'Money.add', '--json'], ['refs', 'Money.add', '--json', '--verbose']]) {
      const verbose = box.run(args);
      assert.deepEqual([verbose.status, verbose.stdout], [plain.status, plain.stdout]);
      assert.match(verbose.stderr, /backend tsgo/);
    }
    assert.equal(plain.stderr, '');
  });

  test('--max caps the list and keeps the true total', () => {
    const answer = box.json(['refs', 'Money', '--max', '2']);
    assert.equal(answer.results.length, 2);
    assert.ok(answer.total > 10);
    assert.match(box.run(['refs', 'Money', '--max', '2']).stdout, /… \d+ more; raise --max/);
  });

  test('exit codes: 1 for nothing found, 2 for usage', () => {
    assert.equal(box.run(['def', 'NoSuchThing']).status, 1);
    for (const args of [[], ['nope'], ['refs'], ['refs', 'a', 'b'], ['refs', 'Money', '--max', '0'], ['def', 'a b'],
      ['def', 'Money', '--include-decl'], ['def', 'Money', '--kind', 'thing'], ['def', 'Money', '--root', '/no/such'],
      ['outline', 'missing.ts'], ['outline', '/etc/hosts']])
      assert.equal(box.run(args).status, 2, args.join(' '));
  });

  test('--file accepts paths relative to the shell directory or the root', () => {
    box.git('init', '-q'); // Makes the fixture its own root when called from a subdirectory.
    for (const [file, cwd] of [['src/core/money.ts', box.root], ['money.ts', `${box.root}/src/core`], ['src/core/money.ts', `${box.root}/src/core`]])
      assert.equal(box.json(['def', 'Money', '--file', file], cwd).results[0].path, 'src/core/money.ts');
  });
});
