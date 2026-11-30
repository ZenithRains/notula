declare module '@codemirror/language' {
  // The Obsidian host supplies the language parser at runtime.
  export const syntaxTree: import('../../src/integrations/obsidian.js').ObsidianLivePreviewHost['syntaxTree'];
}
