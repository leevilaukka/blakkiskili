// Gives `Database.query` of a fixed string the row and parameters of that very SQL, from queries.gen.ts, which
// `bun run sql:types` writes by preparing the queries in src/ against the migrated schema. Types
// only: at run time it is bun:sqlite as ever. SQL built from pieces isn't in there and gives
// `unknown` rows, which need a cast.

import type { Queries } from "./queries.gen.ts";

/** The SQL in src/ whose row has these columns, for a helper that takes SQL. */
export type SqlGiving<Row, Params = unknown> = {
  [Sql in keyof Queries]: [Queries[Sql][0]] extends [never] ? never : Queries[Sql] extends [Row, Params] ? Sql : never;
}[keyof Queries];

declare module "bun:sqlite" {
  interface Database {
    query<Sql extends keyof Queries>(sql: Sql): Statement<Queries[Sql][0], Queries[Sql][1]>;
  }
}
