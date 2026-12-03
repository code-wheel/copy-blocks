// The copy-blocks mod's state: which block was copied last, and until when its mark reads "✓ copied!".
export type Copied = { name: string; until: number }

declare module 'claude-code' {
  interface PluginState {
    'copy-blocks': { copied: Shaped<Copied | null> }
  }
}
