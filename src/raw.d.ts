declare module "*?raw" {
  const value: string;
  export default value;
}
interface ImportMeta {
  glob<T>(
    pattern: string,
    options: { eager: true; query: string; import: string },
  ): Record<string, T>;
}
declare module "*.wasm" {
  const value: WebAssembly.Module;
  export default value;
}
