import type { StoryEntity, StoryEntityType } from "./project-types"

export const createStoryEntity = (
  type: StoryEntityType,
  name: string,
  extras?: Partial<Pick<StoryEntity, "aliases" | "summary" | "notes" | "color">>,
): StoryEntity => {
  const now = new Date().toISOString()
  const trimmedName = name.trim() || (type === "character" ? "New Character" : type === "location" ? "New Location" : "New Item")

  return {
    id: `entity-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    type,
    name: trimmedName,
    aliases: (extras?.aliases ?? []).map((alias) => alias.trim()).filter(Boolean),
    summary: extras?.summary?.trim() ?? "",
    notes: extras?.notes?.trim() ?? "",
    color: extras?.color,
    createdAt: now,
    updatedAt: now,
  }
}

export const listStoryEntities = (entities: Record<string, StoryEntity>): StoryEntity[] => {
  return Object.values(entities).sort((a, b) => {
    if (a.type !== b.type) return a.type.localeCompare(b.type)
    return a.name.localeCompare(b.name)
  })
}

const haystackForEntity = (entity: StoryEntity): string => {
  return [entity.name, ...entity.aliases, entity.summary].join(" ").toLowerCase()
}

export const matchStoryEntities = (entities: Record<string, StoryEntity>, query: string, limit = 8): StoryEntity[] => {
  const normalizedQuery = query.trim().toLowerCase()
  const all = listStoryEntities(entities)
  if (!normalizedQuery) return all.slice(0, limit)

  const scored = all
    .map((entity) => {
      const haystack = haystackForEntity(entity)
      const name = entity.name.toLowerCase()
      let score = 0
      if (name === normalizedQuery) score = 100
      else if (name.startsWith(normalizedQuery)) score = 80
      else if (entity.aliases.some((alias) => alias.toLowerCase().startsWith(normalizedQuery))) score = 70
      else if (haystack.includes(normalizedQuery)) score = 40
      return { entity, score }
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.entity.name.localeCompare(b.entity.name))

  return scored.slice(0, limit).map((entry) => entry.entity)
}

export const upsertStoryEntity = (
  entities: Record<string, StoryEntity>,
  entity: StoryEntity,
): Record<string, StoryEntity> => {
  return {
    ...entities,
    [entity.id]: {
      ...entity,
      name: entity.name.trim() || entity.name,
      aliases: entity.aliases.map((alias) => alias.trim()).filter(Boolean),
      updatedAt: new Date().toISOString(),
    },
  }
}

export const removeStoryEntity = (entities: Record<string, StoryEntity>, entityId: string): Record<string, StoryEntity> => {
  if (!entities[entityId]) return entities
  const next = { ...entities }
  delete next[entityId]
  return next
}
