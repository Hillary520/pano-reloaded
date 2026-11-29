import Gio from '@girs/gio-2.0';
import { ClipboardQueryBuilder, db, isGdaAvailable, type SaveDBItem } from '@pano/utils/db';
import { deleteDirectory } from '@pano/utils/shell';

function fail(reason: string = 'fail was called in a test.'): never {
  throw new Error(reason);
}

const SQLITE_DB_PATH = 'tests/database/';
const JSON_DB_PATH = 'tests/database_json/';

async function prepareDir(dirPath: string): Promise<[string, Gio.File]> {
  const file = Gio.File.new_for_path(dirPath);
  if (file.query_exists(null)) {
    await deleteDirectory(file);
  }

  file.make_directory_with_parents(null);

  const path = file.get_path();
  if (!path) {
    fail('DB Path error');
  }
  return [path, file];
}

async function cleanupDir(dirPath: string): Promise<void> {
  const file = Gio.File.new_for_path(dirPath);
  if (file.query_exists(null)) {
    await deleteDirectory(file);
  }
}

function runBackendSuite(backendLabel: string, dirPath: string, forceJson: boolean) {
  describe(`db (${backendLabel})`, () => {
    it('prepares backend', async () => {
      const [path] = await prepareDir(dirPath);
      db.setup(path, { forceJson });
      expect(db.getActiveBackendName()).toBe(forceJson ? 'json' : 'sqlite');
    });

    it('storing and loading should work with values that need escaping', () => {
      const testValues: string[] = [
        'a simple string',
        'a string that has many \\ in it \\\\n \\\\begin{math}',
        "also \\' need escaping in sql queries '''''''' ' ' '' ''' \\' \\\\'",
        '% example LaTeX document from: https://guides.nyu.edu/LaTeX/sample-document\n' +
          '\n' +
          '\\documentclass{article}\n' +
          '\\begin{document}\n' +
          '    \\textbf{Hello World!}\n' +
          '\\end{document}\n',
      ];

      for (const content of testValues) {
        const dbItem: SaveDBItem = {
          content,
          copyDate: new Date(),
          isFavorite: false,
          itemType: 'TEXT',
          matchValue: content,
          searchValue: content,
          sourceApp: 'org.gnome.Terminal',
        };

        const result = db.save(dbItem);
        expect(result).not.toEqual(null);

        const foundItems = db.query(new ClipboardQueryBuilder().withId(result!.id).build());
        expect(foundItems.length).toBe(1);
        expect(foundItems[0]!.content).toBe(content);
        expect(foundItems[0]!.sourceApp).toBe('org.gnome.Terminal');
      }
    });

    it('supports updating, querying by sourceApp/olderThan/limit, and deleting', () => {
      const oldDate = new Date('2025-01-01T00:00:00.000Z');
      const newDate = new Date('2026-06-01T00:00:00.000Z');
      const cutoff = new Date('2026-01-01T00:00:00.000Z');

      const oldItem = db.save({
        content: 'old secret',
        copyDate: oldDate,
        isFavorite: false,
        itemType: 'TEXT',
        matchValue: 'old secret',
        searchValue: 'old secret firefox',
        sourceApp: 'firefox',
      });
      const favOldItem = db.save({
        content: 'old favorite',
        copyDate: oldDate,
        isFavorite: true,
        itemType: 'TEXT',
        matchValue: 'old favorite',
        searchValue: 'old favorite firefox',
        sourceApp: 'firefox',
      });
      const newItem = db.save({
        content: 'recent code',
        copyDate: newDate,
        isFavorite: false,
        itemType: 'CODE',
        matchValue: 'recent code',
        searchValue: 'recent code code',
        sourceApp: 'code',
      });

      expect(oldItem).not.toEqual(null);
      expect(favOldItem).not.toEqual(null);
      expect(newItem).not.toEqual(null);

      const updated = db.update({
        ...newItem!,
        content: 'updated code',
        matchValue: 'updated code',
      });
      expect(updated?.content).toBe('updated code');

      const firefoxItems = db.query(new ClipboardQueryBuilder().withSourceApp('firefox').build());
      expect(firefoxItems.length).toBe(2);

      const expiredNonFav = db.query(new ClipboardQueryBuilder().withFavorites(false).withOlderThan(cutoff).build());
      expect(expiredNonFav.length).toBe(1);
      expect(expiredNonFav[0]!.id).toBe(oldItem!.id);

      const limited = db.query(new ClipboardQueryBuilder().withLimit(2, 0).build());
      expect(limited.length).toBe(2);

      db.delete(oldItem!.id);
      const afterDelete = db.query(new ClipboardQueryBuilder().withId(oldItem!.id).build());
      expect(afterDelete.length).toBe(0);
    });

    it('shuts down backend cleanly', () => {
      db.shutdown();
      expect(db.getActiveBackendName()).toBe(null);
    });
  });
}

afterAll(async () => {
  db.shutdown();
  await cleanupDir(SQLITE_DB_PATH);
  await cleanupDir(JSON_DB_PATH);
});

if (isGdaAvailable()) {
  runBackendSuite('sqlite', SQLITE_DB_PATH, false);
}
runBackendSuite('json', JSON_DB_PATH, true);
