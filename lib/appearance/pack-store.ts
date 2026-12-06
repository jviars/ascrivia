"use client"

// Packs used to be kept on the device in IndexedDB: ones imported before the Stationer, and themes made
// in the theme editor. Writers can no longer import or make their own, so this reads which ones a device
// still has, so that whatever was in use from them goes back to the default, and deletes the lot.

const DB_NAME = "ascrivia-packs"
const PACKS = "packs"

export async function clearStoredPacks(): Promise<string[]> {
  if (typeof indexedDB === "undefined") return []
  const database = await new Promise<IDBDatabase | null>((resolve) => {
    const request = indexedDB.open(DB_NAME)
    // Asked to create the database means this device never kept any packs; don't make one now.
    request.onupgradeneeded = () => request.transaction?.abort()
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => resolve(null)
    request.onblocked = () => resolve(null)
  })
  if (!database) return []
  try {
    if (!database.objectStoreNames.contains(PACKS)) return []
    return await new Promise<string[]>((resolve, reject) => {
      const request = database.transaction(PACKS).objectStore(PACKS).getAllKeys()
      request.onsuccess = () => resolve(request.result.map(String))
      request.onerror = () => reject(request.error)
    })
  } finally {
    database.close()
    indexedDB.deleteDatabase(DB_NAME)
  }
}
