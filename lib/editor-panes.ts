export type EditorSplitLayout = "side-by-side" | "stacked"

export const resolveSplitLayout = (
  layout: EditorSplitLayout | null,
  compact: boolean,
): EditorSplitLayout | null => {
  if (!layout) return null
  if (compact) return "stacked"
  return layout
}

export const toggleSplitLayout = (
  current: EditorSplitLayout | null,
  next: EditorSplitLayout,
): EditorSplitLayout | null => {
  return current === next ? null : next
}
