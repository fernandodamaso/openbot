import type { DatabaseSync } from "node:sqlite";
import { afterEach } from "vitest";

const databases: DatabaseSync[] = [];

afterEach(() => {
  for (const database of databases.splice(0)) database.close();
});

export function tracked(database: DatabaseSync): DatabaseSync {
  databases.push(database);
  return database;
}

export function columns(database: DatabaseSync, table: string) {
  return database.prepare(`SELECT name, type, "notnull", dflt_value, pk FROM pragma_table_info(?)`).all(table);
}

export function indexes(database: DatabaseSync, table: string) {
  return database
    .prepare(
      `SELECT list.name, list."unique", list.partial,
              (SELECT group_concat(info.name, ',') FROM pragma_index_info(list.name) AS info) AS columns,
              (SELECT CASE WHEN instr(upper(sql), ' WHERE ') > 0 THEN substr(sql, instr(upper(sql), ' WHERE ') + 7) END
                 FROM sqlite_master WHERE type = 'index' AND name = list.name) AS condition
         FROM pragma_index_list(?) AS list
        WHERE list.origin <> 'pk' OR list.name NOT LIKE 'sqlite_autoindex_%'
        ORDER BY list.name`,
    )
    .all(table)
    .map((row) => ({
      ...row,
      condition: typeof row.condition === "string" ? row.condition.replace(/\s+/g, " ").trim() : null,
    }));
}
