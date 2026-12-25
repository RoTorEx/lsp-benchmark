export type Token<T> = { readonly key: string; readonly sample?: T };
export const token = <T>(key: string): Token<T> => ({ key });

/** Minimal dependency-injection container. */
export class Container {
  private factories = new Map<string, () => unknown>();

  bind<T>(id: Token<T>, factory: () => T): this {
    this.factories.set(id.key, factory);
    return this;
  }

  resolve<T>(id: Token<T>): T {
    const factory = this.factories.get(id.key);
    if (!factory) throw new Error(`nothing bound to ${id.key}`);
    return factory() as T;
  }
}
