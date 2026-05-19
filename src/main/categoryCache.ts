import { app } from "electron";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { TicketCategory, TicketCategoryCacheEntry } from "../shared/types.js";

export type TicketCategoryCache = Record<string, TicketCategoryCacheEntry>;

function cachePath() {
  return join(app.getPath("userData"), "ticket-category-cache.json");
}

export async function loadCategoryCache(): Promise<TicketCategoryCache> {
  try {
    const raw = await readFile(cachePath(), "utf8");
    const parsed = JSON.parse(raw) as TicketCategoryCache;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export async function saveCategoryCache(cache: TicketCategoryCache) {
  await mkdir(dirname(cachePath()), { recursive: true });
  await writeFile(cachePath(), JSON.stringify(cache, null, 2), "utf8");
}

export async function saveTicketCategory(
  ticket: string,
  category: TicketCategory,
  reason?: string
): Promise<TicketCategoryCache> {
  const cache = await loadCategoryCache();
  cache[ticket] = {
    category,
    reason,
    categorizedAt: new Date().toISOString()
  };
  await saveCategoryCache(cache);
  return cache;
}
