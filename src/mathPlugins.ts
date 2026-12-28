import type { Options } from "react-markdown";
import katex from "rehype-katex";
export { default } from "remark-math";

// rehype-katex falls back to escaped source for malformed TeX.
export const plugins: NonNullable<Options["rehypePlugins"]> = [
  [katex, { trust: false, maxExpand: 600, maxSize: 20, throwOnError: false }],
];
