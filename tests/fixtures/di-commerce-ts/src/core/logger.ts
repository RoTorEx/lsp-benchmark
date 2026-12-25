export interface Logger {
  log(message: string): void;
}

export class MemoryLogger implements Logger {
  readonly lines: string[] = [];

  log(message: string): void {
    this.lines.push(message);
  }
}
