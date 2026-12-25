export type Handler<E> = (event: E) => void;

export class EventBus<E extends { type: string }> {
  private handlers = new Map<string, Handler<E>[]>();

  on(type: E['type'], handler: Handler<E>): void {
    this.handlers.set(type, [...(this.handlers.get(type) ?? []), handler]);
  }

  emit(event: E): void {
    this.handlers.get(event.type)?.forEach((handler) => handler(event));
  }
}
