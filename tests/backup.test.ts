import { parseBackup, serializeBackup } from '@pano/utils/backup';
import type { DBItem } from '@pano/utils/db';

describe('backup', () => {
  it('round-trips DBItems through serializeBackup and parseBackup', () => {
    const sample: DBItem[] = [
      {
        id: 1,
        itemType: 'TEXT',
        content: 'hello world',
        copyDate: new Date('2026-10-15T12:00:00.000Z'),
        isFavorite: true,
        matchValue: 'hello world',
        searchValue: 'hello world kitty',
        sourceApp: 'kitty',
      },
      {
        id: 2,
        itemType: 'CODE',
        content: 'const x = 42;',
        copyDate: new Date('2026-10-16T08:30:00.000Z'),
        isFavorite: false,
        matchValue: 'const x = 42;',
      },
    ];

    const json = serializeBackup(sample);
    const restored = parseBackup(json);

    expect(restored.length).toBe(2);
    expect(restored[0]!.itemType).toBe('TEXT');
    expect(restored[0]!.content).toBe('hello world');
    expect(restored[0]!.isFavorite).toBe(true);
    expect(restored[0]!.sourceApp).toBe('kitty');
    expect(restored[0]!.copyDate.toISOString()).toBe('2026-10-15T12:00:00.000Z');
    expect(restored[1]!.itemType).toBe('CODE');
    expect(restored[1]!.isFavorite).toBe(false);
  });

  it('skips malformed entries and rejects invalid containers', () => {
    const parsed = parseBackup(
      JSON.stringify({
        version: 1,
        items: [
          { itemType: 'INVALID', content: 'x', matchValue: 'x' },
          { itemType: 'TEXT', content: 123, matchValue: 'x' },
          { itemType: 'COLOR', content: '#ff00ff', matchValue: '#ff00ff', isFavorite: true },
        ],
      }),
    );
    expect(parsed.length).toBe(1);
    expect(parsed[0]!.itemType).toBe('COLOR');
    expect(parsed[0]!.content).toBe('#ff00ff');

    let threw = false;
    try {
      parseBackup(JSON.stringify({ version: 1 }));
    } catch (_err) {
      threw = true;
    }
    expect(threw).toBe(true);
  });
});
