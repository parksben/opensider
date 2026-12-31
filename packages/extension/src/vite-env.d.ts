/// <reference types="vite/client" />

declare module "*.svg?raw" {
  const svg: string;
  export default svg;
}
