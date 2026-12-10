export const FONTS = [
  ['default', 'Default', 'Inter, "Segoe UI", system-ui, -apple-system, Roboto, Arial, sans-serif'],
  ['mono', 'Monospace', 'JetBrains Mono, "Cascadia Mono", Consolas, ui-monospace, Menlo, monospace'],
  ['system', 'System Sans', 'system-ui, sans-serif'],
  ['arial', 'Arial', 'Arial, sans-serif'],
  ['verdana', 'Verdana', 'Verdana, sans-serif'],
  ['georgia', 'Georgia', 'Georgia, serif'],
  ['times', 'Times New Roman', 'Times New Roman, serif'],
  ['courier', 'Courier New', 'Courier New, monospace']
] as const;

export function fontStack(id?: string) {
  return FONTS.find(([key]) => key === id)?.[2] ?? FONTS[0][2];
}
