// The engine runs unchanged in browsers, Node, and workers, so it compiles
// against pure ES libs. These two host globals exist in every target env.
declare const console: {
  log(...args: unknown[]): void
  warn(...args: unknown[]): void
  error(...args: unknown[]): void
}
declare function structuredClone<T>(value: T): T
declare function btoa(data: string): string
declare function atob(data: string): string
declare class TextEncoder {
  encode(input: string): Uint8Array
}
