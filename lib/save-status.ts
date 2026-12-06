export type SaveStatus = "unsaved" | "saving" | "saved" | "failed"

export const saveStatusLabel = (status: SaveStatus): string => {
  switch (status) {
    case "saving":
      return "Saving"
    case "saved":
      return "Saved"
    case "failed":
      return "Save failed"
    case "unsaved":
      return "Unsaved"
  }
}
