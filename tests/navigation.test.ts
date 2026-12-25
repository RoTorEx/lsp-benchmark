import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { paths, places, Sandbox } from './helpers.ts';

for (const backend of ['tsgo', 'typescript-language-server']) {
  describe(`navigation with ${backend}`, () => {
    let box: Sandbox;
    before(() => (box = new Sandbox({ LSP_NAV_BACKEND: backend })));
    after(() => box.close());

    test('uses the requested backend', () => {
      assert.equal(box.json(['def', 'Money']).backend, backend);
    });

    test('impls finds every implementation and no decoys', () => {
      const expected = [
        'src/payments/base-processor.ts  export abstract class BaseProcessor implements PaymentProcessor {',
        'src/payments/card-processor.ts  export class CardProcessor extends BaseProcessor {',
        'src/payments/free-processor.ts  export const freeProcessor: PaymentProcessor = {',
        'src/payments/invoice-processor.ts  export class InvoiceProcessor implements PaymentProcessor {',
        'src/payments/wallet-processor.ts  export class WalletProcessor extends BaseProcessor {',
      ];
      const other = [
        'worker/priority-card-processor.ts  export class PriorityCardProcessor extends CardProcessor {}',
        'worker/retry-processor.ts  export class RetryProcessor implements PaymentProcessor {',
      ];
      const found = places(box.json(['impls', 'PaymentProcessor']));
      if (backend === 'tsgo') assert.deepEqual(found, [...expected, ...other]);
      // tsserver does not promise implementations from other projects; the CLI warns about it.
      else assert.deepEqual(found.filter((place) => !other.includes(place)), expected);
    });

    test('impls of an abstract method', () => {
      assert.deepEqual(paths(box.json(['impls', 'Carrier.quote'])), [
        'src/shipping/courier-carrier.ts',
        'src/shipping/post-carrier.ts',
      ]);
    });

    test('refs of a method exclude same-named methods, comments and strings', () => {
      const answer = box.json(['refs', 'OrderValidator.validate']);
      const direct = answer.results.filter((hit: any) => !hit.via);
      assert.deepEqual(places({ results: direct }), [
        'src/app/preview.ts  return validator.validate(order).ok ? \'ready\' : (firstProblem(order, [validator]) ?? \'invalid\');',
        'src/orders/place-order.ts  const checked = this.validator.validate(order);',
        'worker/revalidate.ts  export const revalidate = (orders: Order[]) => orders.filter((order) => new OrderValidator().validate(order).ok);',
      ]);
      // Calls through the shared interface may reach OrderValidator, so they are listed but labelled.
      const indirect = answer.results.filter((hit: any) => hit.via);
      assert.deepEqual([...new Set(indirect.map((hit: any) => hit.via))], ['Validator.validate']);
      assert.deepEqual(paths({ results: indirect }), ['src/validation/run-all.ts', 'src/validation/validator.ts']);
      assert.equal(answer.direct, 3);
    });

    test('refs of a method named like an Array method', () => {
      const files = paths(box.json(['refs', 'Money.map']));
      assert.deepEqual(files, ['src/orders/total.ts', 'src/payments/card-processor.ts', 'src/payments/wallet-processor.ts']);
    });

    test('refs through a renaming barrel', () => {
      assert.ok(paths(box.json(['refs', 'PaymentProcessor'])).includes('src/payments/index.ts'));
      const viaBarrel = box.json(['def', 'Gateway', '--file', 'src/app/tokens.ts']);
      assert.match(viaBarrel.error ?? '', /no symbol named Gateway/); // The declared name is PaymentProcessor.
    });

    test('--include-decl adds exactly the declaration', () => {
      const without = box.json(['refs', 'orderTotal']);
      const including = box.json(['refs', 'orderTotal', '--include-decl']);
      assert.equal(including.total, without.total + 1);
      assert.ok(paths(including).includes('src/orders/total.ts'));
    });

    test('def prints a short signature block', () => {
      const [hit] = box.json(['def', 'PlaceOrder']).results;
      assert.equal(`${hit.path}:${hit.line}:${hit.col}`, 'src/orders/place-order.ts:8:14');
      assert.ok(hit.signature.length <= 5 && hit.signature[0].includes('class PlaceOrder'));
    });

    test('def follows a usage when --file only uses the symbol', () => {
      const [hit] = box.json(['def', 'OrderValidator.validate', '--file', 'src/orders/place-order.ts']).results;
      assert.equal(hit.path, 'src/validation/order-validator.ts');
    });

    test('members inherited from a base class resolve to the base', () => {
      const [hit] = box.json(['def', 'CardProcessor.process']).results;
      assert.equal(hit.path, 'src/payments/base-processor.ts');
      assert.equal(hit.inheritedBy, 'CardProcessor');
    });

    test('hover shows the type and JSDoc', () => {
      const [hit] = box.json(['hover', 'Command.execute']).results;
      assert.match(hit.type, /Command<Input, Output>\.execute\(input: Input\): Output/);
      assert.match(box.json(['hover', 'Command']).results[0].docs, /Every use case is a command/);
    });

    test('--kind narrows by declaration kind', () => {
      assert.equal(box.json(['def', 'Order', '--kind', 'type']).results[0].kind, 'type');
      assert.equal(box.json(['def', 'Order', '--kind', 'class']).error, 'no class named Order');
    });

    test('an ambiguous name lists qualified candidates', () => {
      const answer = box.json(['refs', 'execute']);
      assert.deepEqual(answer.candidates.map((item: any) => item.name).sort(), [
        'CancelOrder.execute',
        'Command.execute',
        'PlaceOrder.execute',
        'ShipOrder.execute',
      ]);
      assert.equal(box.run(['refs', 'execute']).status, 3);
    });

    test('outline lists members but not locals', () => {
      const { results } = box.json(['outline', 'src/core/container.ts']);
      assert.deepEqual(
        results.map((hit: any) => `${'-'.repeat(hit.depth)}${hit.kind} ${hit.name} ${hit.line}-${hit.endLine}`),
        ['type Token 1-1', 'const token 2-2', 'class Container 5-18', '-property factories 6-6', '-method bind 8-11', '-method resolve 13-17'],
      );
    });

    test('check reports type errors only when asked', () => {
      assert.equal(box.json(['check']).total, 0);
      const original = box.read('src/orders/total.ts');
      box.replace('src/orders/total.ts', 'new Money(0)', "new Money('0')");
      const [error] = box.json(['check', 'src/orders/total.ts']).results;
      assert.match(error.text, /^error TS2345: /);
      assert.equal(box.run(['refs', 'orderTotal']).stderr, '');
      box.write('src/orders/total.ts', original);
      assert.equal(box.json(['check', 'src/orders/total.ts']).total, 0);
    });
  });
}
