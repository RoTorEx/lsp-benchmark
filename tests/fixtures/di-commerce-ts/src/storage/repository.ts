export interface Repository<T extends { id: string }> {
  save(item: T): void;
  find(id: string): T | undefined;
}
