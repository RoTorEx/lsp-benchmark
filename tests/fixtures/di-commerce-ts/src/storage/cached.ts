import type { Repository } from './repository.ts';

/** Generic wrapper around any repository. */
export class Cached<T extends { id: string }> implements Repository<T> {
  private cache = new Map<string, T>();

  constructor(private inner: Repository<T>) {}

  save(item: T): void {
    this.cache.set(item.id, item);
    this.inner.save(item);
  }

  find(id: string): T | undefined {
    return this.cache.get(id) ?? this.inner.find(id);
  }
}
