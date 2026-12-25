/** Every use case is a command with one `.execute()` method. */
export interface Command<Input, Output> {
  execute(input: Input): Output;
}
