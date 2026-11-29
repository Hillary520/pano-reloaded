import type Gda5 from '@girs/gda-5.0';
import Gio from '@girs/gio-2.0';
import { add_expr_value, type DataModelIter, type SqlBuilder, unescape_string } from '@pano/utils/gda_compatibility';
import { logger } from '@pano/utils/shell';

const debug = logger('database');

let GdaModule: typeof Gda5 | null = null;
try {
  // @ts-expect-error external GI module resolved at runtime; optional when using JSON fallback
  const mod = (await import('gi://Gda?version=5.0')) as { default?: typeof Gda5 };
  GdaModule = mod.default ?? null;
} catch (_err) {
  GdaModule = null;
}

export function isGdaAvailable(): boolean {
  return GdaModule !== null;
}

export type ItemType = 'IMAGE' | 'LINK' | 'TEXT' | 'CODE' | 'COLOR' | 'EMOJI' | 'FILE';

export type DBItem = {
  id: number;
  itemType: ItemType;
  content: string;
  copyDate: Date;
  isFavorite: boolean;
  matchValue: string;
  searchValue?: string | undefined;
  metaData?: string | undefined;
  sourceApp?: string | undefined;
};

export type SaveDBItem = Omit<DBItem, 'id'>;

export interface ClipboardQuerySpec {
  id?: number | null | undefined;
  itemTypes?: ItemType[] | null | undefined;
  content?: string | null | undefined;
  matchValue?: string | null | undefined;
  containingContent?: string | null | undefined;
  containingSearchValue?: string | null | undefined;
  sourceApp?: string | null | undefined;
  isFavorite?: boolean | null | undefined;
  olderThan?: Date | null | undefined;
  limit?: number | undefined;
  offset?: number | undefined;
}

export class ClipboardQuery {
  readonly spec: ClipboardQuerySpec;

  constructor(spec: ClipboardQuerySpec) {
    this.spec = spec;
  }
}

export class ClipboardQueryBuilder {
  private readonly spec: ClipboardQuerySpec = {};

  withLimit(limit: number, offset: number) {
    this.spec.limit = limit;
    this.spec.offset = offset;
    return this;
  }

  withId(id?: number | null) {
    if (id !== null && id !== undefined) {
      this.spec.id = id;
    }
    return this;
  }

  withItemTypes(itemTypes?: ItemType[] | null) {
    if (itemTypes !== null && itemTypes !== undefined) {
      this.spec.itemTypes = [...itemTypes];
    }
    return this;
  }

  withContent(content?: string | null) {
    if (content !== null && content !== undefined) {
      this.spec.content = content;
    }
    return this;
  }

  withMatchValue(matchValue?: string | null) {
    if (matchValue !== null && matchValue !== undefined) {
      this.spec.matchValue = matchValue;
    }
    return this;
  }

  withContainingContent(content?: string | null) {
    if (content !== null && content !== undefined) {
      this.spec.containingContent = content;
    }
    return this;
  }

  withContainingSearchValue(searchValue?: string | null) {
    if (searchValue !== null && searchValue !== undefined) {
      this.spec.containingSearchValue = searchValue;
    }
    return this;
  }

  withSourceApp(sourceApp?: string | null) {
    if (sourceApp !== null && sourceApp !== undefined) {
      this.spec.sourceApp = sourceApp;
    }
    return this;
  }

  withFavorites(include: boolean) {
    if (include !== null && include !== undefined) {
      this.spec.isFavorite = include;
    }
    return this;
  }

  withOlderThan(date?: Date | null) {
    if (date !== null && date !== undefined) {
      this.spec.olderThan = date;
    }
    return this;
  }

  build(): ClipboardQuery {
    return new ClipboardQuery({ ...this.spec });
  }
}

interface StorageBackend {
  setup(dbPath: string): void;
  save(dbItem: SaveDBItem): DBItem | null;
  update(dbItem: DBItem): DBItem | null;
  delete(id: number): void;
  query(clipboardQuery: ClipboardQuery): DBItem[];
  start(dbPath: string): void;
  shutdown(): void;
}

class SqliteGdaBackend implements StorageBackend {
  private Gda: typeof Gda5;
  private connection: Gda5.Connection | null = null;

  constructor(gda: typeof Gda5) {
    this.Gda = gda;
  }

  private init(dbPath: string) {
    this.connection = new this.Gda.Connection({
      provider: this.Gda.Config.get_provider('SQLite'),
      cncString: `DB_DIR=${dbPath};DB_NAME=pano`,
    });
    this.connection.open();
  }

  setup(dbPath: string) {
    this.init(dbPath);
    if (!this.connection || !this.connection.is_opened()) {
      debug('connection is not opened');
      return;
    }

    this.connection.execute_non_select_command(`
      create table if not exists clipboard
      (
          id          integer not null constraint clipboard_pk primary key autoincrement,
          itemType    text not null,
          content     text not null,
          copyDate    text not null,
          isFavorite  integer not null,
          matchValue  text not null,
          searchValue text,
          metaData    text,
          sourceApp   text
      );
    `);

    this.connection.execute_non_select_command(`
      create unique index if not exists clipboard_id_uindex on clipboard (id);
    `);

    try {
      this.connection.execute_non_select_command('alter table clipboard add column sourceApp text;');
    } catch (_err) {
      // Column already exists on migrated databases
    }
  }

  save(dbItem: SaveDBItem): DBItem | null {
    if (!this.connection || !this.connection.is_opened()) {
      debug('connection is not opened');
      return null;
    }

    const builder = new this.Gda.SqlBuilder({
      stmt_type: this.Gda.SqlStatementType.INSERT,
    }) as SqlBuilder<DBItem>;

    builder.set_table('clipboard');
    //Note: casting required, since this is a gjs convention, that you don't have to pass a GObject.Value, this is needed for the C API, but GJS constructs it on the fly
    builder.add_field_value_as_gvalue('itemType', dbItem.itemType);
    builder.add_field_value_as_gvalue('content', dbItem.content);
    builder.add_field_value_as_gvalue('copyDate', dbItem.copyDate.toISOString());
    builder.add_field_value_as_gvalue('isFavorite', +dbItem.isFavorite);
    builder.add_field_value_as_gvalue('matchValue', dbItem.matchValue);
    if (dbItem.searchValue) {
      builder.add_field_value_as_gvalue('searchValue', dbItem.searchValue);
    }
    if (dbItem.metaData) {
      builder.add_field_value_as_gvalue('metaData', dbItem.metaData);
    }
    if (dbItem.sourceApp) {
      builder.add_field_value_as_gvalue('sourceApp', dbItem.sourceApp);
    }
    const [_, row] = this.connection.statement_execute_non_select(builder.get_statement(), null);
    const id = row?.get_nth_holder(0).get_value() as any as number;
    if (!id) {
      return null;
    }
    return {
      id,
      itemType: dbItem.itemType,
      content: dbItem.content,
      copyDate: dbItem.copyDate,
      isFavorite: dbItem.isFavorite,
      matchValue: dbItem.matchValue,
      searchValue: dbItem.searchValue,
      metaData: dbItem.metaData,
      sourceApp: dbItem.sourceApp,
    };
  }

  update(dbItem: DBItem): DBItem | null {
    if (!this.connection || !this.connection.is_opened()) {
      debug('connection is not opened');
      return null;
    }

    const builder = new this.Gda.SqlBuilder({
      stmt_type: this.Gda.SqlStatementType.UPDATE,
    }) as SqlBuilder<DBItem>;

    builder.set_table('clipboard');
    //Note: casting required, since this is a gjs convention, that you don't have to pass a GObject.Value, this is needed for the C API, but GJS constructs it on the fly
    builder.add_field_value_as_gvalue('itemType', dbItem.itemType);
    builder.add_field_value_as_gvalue('content', dbItem.content);
    builder.add_field_value_as_gvalue('copyDate', dbItem.copyDate.toISOString());
    builder.add_field_value_as_gvalue('isFavorite', +dbItem.isFavorite);
    builder.add_field_value_as_gvalue('matchValue', dbItem.matchValue);
    if (dbItem.searchValue) {
      builder.add_field_value_as_gvalue('searchValue', dbItem.searchValue);
    }
    if (dbItem.metaData) {
      builder.add_field_value_as_gvalue('metaData', dbItem.metaData);
    }
    if (dbItem.sourceApp) {
      builder.add_field_value_as_gvalue('sourceApp', dbItem.sourceApp);
    }
    builder.set_where(
      builder.add_cond(
        this.Gda.SqlOperatorType.EQ,
        builder.add_field_id('id', 'clipboard'),
        add_expr_value(builder, dbItem.id),
        0,
      ),
    );
    this.connection.statement_execute_non_select(builder.get_statement(), null);

    return dbItem;
  }

  delete(id: number): void {
    if (!this.connection || !this.connection.is_opened()) {
      debug('connection is not opened');
      return;
    }

    const builder = new this.Gda.SqlBuilder({
      stmt_type: this.Gda.SqlStatementType.DELETE,
    });

    builder.set_table('clipboard');
    builder.set_where(
      builder.add_cond(
        this.Gda.SqlOperatorType.EQ,
        builder.add_field_id('id', 'clipboard'),
        add_expr_value(builder, id),
        0,
      ),
    );
    this.connection.statement_execute_non_select(builder.get_statement(), null);
  }

  private buildStatement(spec: ClipboardQuerySpec): Gda5.Statement {
    const builder = new this.Gda.SqlBuilder({
      stmt_type: this.Gda.SqlStatementType.SELECT,
    });
    builder.select_add_field('id', 'clipboard', 'id');
    builder.select_add_field('itemType', 'clipboard', 'itemType');
    builder.select_add_field('content', 'clipboard', 'content');
    builder.select_add_field('copyDate', 'clipboard', 'copyDate');
    builder.select_add_field('isFavorite', 'clipboard', 'isFavorite');
    builder.select_add_field('matchValue', 'clipboard', 'matchValue');
    builder.select_add_field('searchValue', 'clipboard', 'searchValue');
    builder.select_add_field('metaData', 'clipboard', 'metaData');
    builder.select_add_field('sourceApp', 'clipboard', 'sourceApp');

    builder.select_order_by(builder.add_field_id('copyDate', 'clipboard'), false, null);
    builder.select_add_target('clipboard', null);

    const conditions: number[] = [];

    if (spec.id !== null && spec.id !== undefined) {
      conditions.push(
        builder.add_cond(
          this.Gda.SqlOperatorType.EQ,
          builder.add_field_id('id', 'clipboard'),
          add_expr_value(builder, spec.id),
          0,
        ),
      );
    }

    if (spec.itemTypes !== null && spec.itemTypes !== undefined && spec.itemTypes.length > 0) {
      const orConditions = spec.itemTypes.map((itemType) =>
        builder.add_cond(
          this.Gda.SqlOperatorType.EQ,
          builder.add_field_id('itemType', 'clipboard'),
          add_expr_value(builder, itemType),
          0,
        ),
      );
      conditions.push(builder.add_cond_v(this.Gda.SqlOperatorType.OR, orConditions));
    }

    if (spec.content !== null && spec.content !== undefined) {
      conditions.push(
        builder.add_cond(
          this.Gda.SqlOperatorType.EQ,
          builder.add_field_id('content', 'clipboard'),
          add_expr_value(builder, spec.content),
          0,
        ),
      );
    }

    if (spec.matchValue !== null && spec.matchValue !== undefined) {
      conditions.push(
        builder.add_cond(
          this.Gda.SqlOperatorType.EQ,
          builder.add_field_id('matchValue', 'clipboard'),
          add_expr_value(builder, spec.matchValue),
          0,
        ),
      );
    }

    if (spec.containingContent !== null && spec.containingContent !== undefined) {
      conditions.push(
        builder.add_cond(
          this.Gda.SqlOperatorType.LIKE,
          builder.add_field_id('content', 'clipboard'),
          add_expr_value(builder, `%${spec.containingContent}%`),
          0,
        ),
      );
    }

    if (spec.containingSearchValue !== null && spec.containingSearchValue !== undefined) {
      conditions.push(
        builder.add_cond(
          this.Gda.SqlOperatorType.LIKE,
          builder.add_field_id('searchValue', 'clipboard'),
          add_expr_value(builder, `%${spec.containingSearchValue}%`),
          0,
        ),
      );
    }

    if (spec.sourceApp !== null && spec.sourceApp !== undefined) {
      conditions.push(
        builder.add_cond(
          this.Gda.SqlOperatorType.EQ,
          builder.add_field_id('sourceApp', 'clipboard'),
          add_expr_value(builder, spec.sourceApp),
          0,
        ),
      );
    }

    if (spec.isFavorite !== null && spec.isFavorite !== undefined) {
      conditions.push(
        builder.add_cond(
          this.Gda.SqlOperatorType.EQ,
          builder.add_field_id('isFavorite', 'clipboard'),
          add_expr_value(builder, +spec.isFavorite),
          0,
        ),
      );
    }

    if (spec.olderThan !== null && spec.olderThan !== undefined) {
      conditions.push(
        builder.add_cond(
          this.Gda.SqlOperatorType.LT,
          builder.add_field_id('copyDate', 'clipboard'),
          add_expr_value(builder, spec.olderThan.toISOString()),
          0,
        ),
      );
    }

    if (spec.limit !== undefined && spec.offset !== undefined) {
      builder.select_set_limit(add_expr_value(builder, spec.limit), add_expr_value(builder, spec.offset));
    }

    if (conditions.length > 0) {
      builder.set_where(builder.add_cond_v(this.Gda.SqlOperatorType.AND, conditions));
    }

    return builder.get_statement();
  }

  query(clipboardQuery: ClipboardQuery): DBItem[] {
    if (!this.connection || !this.connection.is_opened()) {
      return [];
    }

    const statement = this.buildStatement(clipboardQuery.spec);
    const dm = this.connection.statement_execute_select(statement, null);

    const iter = dm.create_iter() as DataModelIter<DBItem>;
    const itemList: DBItem[] = [];

    while (iter.move_next()) {
      const id = iter.get_value_for_field('id');
      const itemType = iter.get_value_for_field('itemType');
      const content = iter.get_value_for_field('content');
      const contentUnescaped = unescape_string(content) ?? content;
      const copyDate = iter.get_value_for_field('copyDate');
      const isFavorite = iter.get_value_for_field('isFavorite');
      const matchValue = iter.get_value_for_field('matchValue');
      const matchValueUnescaped = unescape_string(matchValue) ?? matchValue;
      const searchValue = iter.get_value_for_field('searchValue');
      const searchValueUnescaped = searchValue ? (unescape_string(searchValue) ?? searchValue) : undefined;
      const rawMetaData = iter.get_value_for_field('metaData');
      const metaData = typeof rawMetaData === 'string' ? rawMetaData : undefined;
      const rawSourceApp = iter.get_value_for_field('sourceApp');
      const sourceApp = typeof rawSourceApp === 'string' && rawSourceApp.length > 0 ? rawSourceApp : undefined;

      itemList.push({
        id,
        itemType,
        content: contentUnescaped,
        copyDate: new Date(copyDate),
        isFavorite: !!isFavorite,
        matchValue: matchValueUnescaped,
        searchValue: searchValueUnescaped,
        metaData,
        sourceApp,
      });
    }

    return itemList;
  }

  start(dbPath: string) {
    if (!this.connection && dbPath) {
      this.init(dbPath);
    }

    if (this.connection && !this.connection.is_opened()) {
      this.connection.open();
    }
  }

  shutdown() {
    if (this.connection && this.connection.is_opened()) {
      this.connection.close();
      this.connection = null;
    }
  }
}

interface SerializedJsonItem {
  id: number;
  itemType: ItemType;
  content: string;
  copyDate: string;
  isFavorite: boolean;
  matchValue: string;
  searchValue?: string | undefined;
  metaData?: string | undefined;
  sourceApp?: string | undefined;
}

interface JsonStoreFile {
  nextId: number;
  items: SerializedJsonItem[];
}

class JsonStorageBackend implements StorageBackend {
  private filePath: string | null = null;
  private dbDir: string | null = null;
  private nextId = 1;
  private items: DBItem[] = [];
  private isOpen = false;
  private decoder = new TextDecoder();
  private encoder = new TextEncoder();

  private loadFromDisk() {
    if (!this.filePath) {
      return;
    }
    const file = Gio.File.new_for_path(this.filePath);
    if (!file.query_exists(null)) {
      this.nextId = 1;
      this.items = [];
      return;
    }

    try {
      const [ok, bytes] = file.load_contents(null);
      if (!ok) {
        this.nextId = 1;
        this.items = [];
        return;
      }
      const raw = JSON.parse(this.decoder.decode(bytes)) as Partial<JsonStoreFile>;
      const loadedItems = Array.isArray(raw.items) ? raw.items : [];
      this.items = loadedItems.map((entry) => ({
        id: entry.id,
        itemType: entry.itemType,
        content: entry.content,
        copyDate: new Date(entry.copyDate),
        isFavorite: Boolean(entry.isFavorite),
        matchValue: entry.matchValue,
        searchValue: entry.searchValue,
        metaData: entry.metaData,
        sourceApp: entry.sourceApp,
      }));
      const maxId = this.items.reduce((max, item) => Math.max(max, item.id), 0);
      this.nextId = typeof raw.nextId === 'number' && raw.nextId > maxId ? raw.nextId : maxId + 1;
    } catch (err) {
      debug(`failed to read json database: ${err}`);
      this.nextId = 1;
      this.items = [];
    }
  }

  private persist() {
    if (!this.filePath || !this.dbDir) {
      return;
    }
    const dir = Gio.File.new_for_path(this.dbDir);
    if (!dir.query_exists(null)) {
      dir.make_directory_with_parents(null);
    }
    const payload: JsonStoreFile = {
      nextId: this.nextId,
      items: this.items.map((item) => ({
        id: item.id,
        itemType: item.itemType,
        content: item.content,
        copyDate: item.copyDate.toISOString(),
        isFavorite: item.isFavorite,
        matchValue: item.matchValue,
        ...(item.searchValue !== undefined ? { searchValue: item.searchValue } : {}),
        ...(item.metaData !== undefined ? { metaData: item.metaData } : {}),
        ...(item.sourceApp !== undefined ? { sourceApp: item.sourceApp } : {}),
      })),
    };
    const file = Gio.File.new_for_path(this.filePath);
    file.replace_contents(
      this.encoder.encode(JSON.stringify(payload)),
      null,
      false,
      Gio.FileCreateFlags.REPLACE_DESTINATION,
      null,
    );
  }

  setup(dbPath: string) {
    this.dbDir = dbPath;
    this.filePath = `${dbPath}/pano.json`;
    this.loadFromDisk();
    this.isOpen = true;
    const file = Gio.File.new_for_path(this.filePath);
    if (!file.query_exists(null)) {
      this.persist();
    }
  }

  save(dbItem: SaveDBItem): DBItem | null {
    if (!this.isOpen) {
      debug('json storage is not opened');
      return null;
    }

    const item: DBItem = {
      id: this.nextId++,
      itemType: dbItem.itemType,
      content: dbItem.content,
      copyDate: new Date(dbItem.copyDate.getTime()),
      isFavorite: dbItem.isFavorite,
      matchValue: dbItem.matchValue,
      searchValue: dbItem.searchValue,
      metaData: dbItem.metaData,
      sourceApp: dbItem.sourceApp,
    };
    this.items.push(item);
    this.persist();
    return { ...item };
  }

  update(dbItem: DBItem): DBItem | null {
    if (!this.isOpen) {
      debug('json storage is not opened');
      return null;
    }

    const index = this.items.findIndex((item) => item.id === dbItem.id);
    if (index < 0) {
      return null;
    }

    this.items[index] = {
      ...dbItem,
      copyDate: new Date(dbItem.copyDate.getTime()),
    };
    this.persist();
    return { ...this.items[index]! };
  }

  delete(id: number): void {
    if (!this.isOpen) {
      debug('json storage is not opened');
      return;
    }

    this.items = this.items.filter((item) => item.id !== id);
    this.persist();
  }

  query(clipboardQuery: ClipboardQuery): DBItem[] {
    if (!this.isOpen) {
      return [];
    }

    const spec = clipboardQuery.spec;
    const filtered = this.items.filter((item) => {
      if (spec.id !== null && spec.id !== undefined && item.id !== spec.id) {
        return false;
      }
      if (
        spec.itemTypes !== null &&
        spec.itemTypes !== undefined &&
        spec.itemTypes.length > 0 &&
        !spec.itemTypes.includes(item.itemType)
      ) {
        return false;
      }
      if (spec.content !== null && spec.content !== undefined && item.content !== spec.content) {
        return false;
      }
      if (spec.matchValue !== null && spec.matchValue !== undefined && item.matchValue !== spec.matchValue) {
        return false;
      }
      if (
        spec.containingContent !== null &&
        spec.containingContent !== undefined &&
        !item.content.toLowerCase().includes(spec.containingContent.toLowerCase())
      ) {
        return false;
      }
      if (
        spec.containingSearchValue !== null &&
        spec.containingSearchValue !== undefined &&
        !(item.searchValue ?? '').toLowerCase().includes(spec.containingSearchValue.toLowerCase())
      ) {
        return false;
      }
      if (spec.sourceApp !== null && spec.sourceApp !== undefined && item.sourceApp !== spec.sourceApp) {
        return false;
      }
      if (spec.isFavorite !== null && spec.isFavorite !== undefined && item.isFavorite !== spec.isFavorite) {
        return false;
      }
      if (
        spec.olderThan !== null &&
        spec.olderThan !== undefined &&
        item.copyDate.getTime() >= spec.olderThan.getTime()
      ) {
        return false;
      }
      return true;
    });

    filtered.sort((a, b) => b.copyDate.getTime() - a.copyDate.getTime());

    const start = spec.offset !== undefined && spec.offset > 0 ? spec.offset : 0;
    const sliced =
      spec.limit !== undefined && spec.limit >= 0 ? filtered.slice(start, start + spec.limit) : filtered.slice(start);

    return sliced.map((item) => ({
      ...item,
      copyDate: new Date(item.copyDate.getTime()),
    }));
  }

  start(dbPath: string) {
    if (!this.isOpen && dbPath) {
      this.setup(dbPath);
    }
  }

  shutdown() {
    this.isOpen = false;
    this.items = [];
  }
}

class Database {
  private backend: StorageBackend | null = null;
  private backendName: 'sqlite' | 'json' | null = null;

  setup(dbPath: string, options?: { forceJson?: boolean }) {
    this.shutdown();
    if (GdaModule !== null && !options?.forceJson) {
      this.backend = new SqliteGdaBackend(GdaModule);
      this.backendName = 'sqlite';
    } else {
      if (!options?.forceJson) {
        debug('libgda is not available; falling back to JSON storage backend');
      }
      this.backend = new JsonStorageBackend();
      this.backendName = 'json';
    }
    this.backend.setup(dbPath);
  }

  getActiveBackendName(): 'sqlite' | 'json' | null {
    return this.backendName;
  }

  save(dbItem: SaveDBItem): DBItem | null {
    return this.backend?.save(dbItem) ?? null;
  }

  update(dbItem: DBItem): DBItem | null {
    return this.backend?.update(dbItem) ?? null;
  }

  delete(id: number): void {
    this.backend?.delete(id);
  }

  query(clipboardQuery: ClipboardQuery): DBItem[] {
    return this.backend?.query(clipboardQuery) ?? [];
  }

  start(dbPath: string) {
    if (!this.backend && dbPath) {
      this.setup(dbPath);
      return;
    }
    this.backend?.start(dbPath);
  }

  shutdown() {
    this.backend?.shutdown();
    this.backend = null;
    this.backendName = null;
  }
}

export const db = new Database();
