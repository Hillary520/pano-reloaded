import type { DBItem, ItemType, SaveDBItem } from '@pano/utils/db';

const VALID_ITEM_TYPES = new Set<ItemType>(['IMAGE', 'LINK', 'TEXT', 'CODE', 'COLOR', 'EMOJI', 'FILE']);

export interface SerializedBackupItem {
  itemType: ItemType;
  content: string;
  copyDate: string;
  isFavorite: boolean;
  matchValue: string;
  searchValue?: string | undefined;
  metaData?: string | undefined;
  sourceApp?: string | undefined;
}

export interface BackupEnvelope {
  version: number;
  exportedAt: string;
  items: SerializedBackupItem[];
}

export function serializeBackup(items: readonly DBItem[]): string {
  const payload: BackupEnvelope = {
    version: 1,
    exportedAt: new Date().toISOString(),
    items: items.map((item) => ({
      itemType: item.itemType,
      content: item.content,
      copyDate: item.copyDate instanceof Date ? item.copyDate.toISOString() : new Date(item.copyDate).toISOString(),
      isFavorite: Boolean(item.isFavorite),
      matchValue: item.matchValue,
      ...(item.searchValue !== undefined ? { searchValue: item.searchValue } : {}),
      ...(item.metaData !== undefined ? { metaData: item.metaData } : {}),
      ...(item.sourceApp !== undefined ? { sourceApp: item.sourceApp } : {}),
    })),
  };

  return JSON.stringify(payload, null, 2);
}

export function parseBackup(json: string): SaveDBItem[] {
  const parsed: unknown = JSON.parse(json);
  const rawItems = Array.isArray(parsed)
    ? parsed
    : typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as { items?: unknown }).items)
      ? (parsed as { items: unknown[] }).items
      : null;

  if (!rawItems) {
    throw new Error('Invalid backup format: expected an items array');
  }

  const result: SaveDBItem[] = [];
  for (const entry of rawItems) {
    if (typeof entry !== 'object' || entry === null) {
      continue;
    }

    const record = entry as Record<string, unknown>;
    const itemType = record['itemType'];
    const content = record['content'];
    const matchValue = record['matchValue'];

    if (
      typeof itemType !== 'string' ||
      !VALID_ITEM_TYPES.has(itemType as ItemType) ||
      typeof content !== 'string' ||
      typeof matchValue !== 'string'
    ) {
      continue;
    }

    const rawDate = record['copyDate'];
    const parsedDate = typeof rawDate === 'string' || typeof rawDate === 'number' ? new Date(rawDate) : new Date();
    const copyDate = Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate;

    result.push({
      itemType: itemType as ItemType,
      content,
      copyDate,
      isFavorite: Boolean(record['isFavorite']),
      matchValue,
      searchValue: typeof record['searchValue'] === 'string' ? record['searchValue'] : undefined,
      metaData: typeof record['metaData'] === 'string' ? record['metaData'] : undefined,
      sourceApp: typeof record['sourceApp'] === 'string' ? record['sourceApp'] : undefined,
    });
  }

  return result;
}
