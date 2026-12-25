declare module "*.png?inline" {
  const dataUrl: string;
  export default dataUrl;
}

declare module "*.jpg?inline" {
  const url: string;
  export default url;
}
