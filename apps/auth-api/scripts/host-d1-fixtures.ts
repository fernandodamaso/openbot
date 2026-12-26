import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { type HostKeyHandover, hostKeyHandoverStatement } from "@openbot/contracts/host-key-handover";
import { Effect, Exit, Schema } from "effect";
import { HOST_D1_TABLES } from "../src/server/host-d1-tables";
import { RemoteControlPlaneError } from "../src/server/remote-control-plane";
import type { AuthUser } from "../src/server/types";
import { type HostKey, sign } from "./host-keys";

const decodeCell = Schema.decodeUnknownSync(Schema.Union([Schema.Null, Schema.String, Schema.Number]));

export type Cell = ReturnType<typeof decodeCell>;

export type Attempt<A> = { readonly ok: true; readonly value: A } | { readonly ok: false; readonly code: string };

export function testUser(id: string): AuthUser {
  return { id, email: `${id}@example.test`, name: id, avatarUrl: null, analyticsEnabled: null, chatColor: null };
}

export function insertUser(database: DatabaseSync, { id, email, name }: AuthUser): void {
  database
    .prepare("INSERT INTO users(id, identity_key, email, name, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 1)")
    .run(id, `email:${email}`, email, name);
}

export function cell(database: DatabaseSync, sql: string, ...values: SQLInputValue[]): Cell {
  const row = database.prepare(sql).get(...values);
  return row ? decodeCell(Object.values(row)[0]) : null;
}

export function jsonRows(database: DatabaseSync, sql: string, ...values: SQLInputValue[]): unknown[] {
  return JSON.parse(JSON.stringify(database.prepare(sql).all(...values)));
}

export function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

export function failOn(database: DatabaseSync, table: string, action: "INSERT" | "UPDATE"): () => void {
  const trigger = `fail_${table}_${action.toLowerCase()}`;
  database.exec(
    `CREATE TRIGGER ${trigger} BEFORE ${action} ON ${table} BEGIN SELECT RAISE(ABORT, 'host write failed'); END`,
  );
  return () => database.exec(`DROP TRIGGER ${trigger}`);
}

export function emptyHostTables(database: DatabaseSync): void {
  database.exec("PRAGMA foreign_keys = OFF");
  for (const { name } of HOST_D1_TABLES) database.exec(`DELETE FROM ${name}`);
  database.exec("PRAGMA foreign_keys = ON");
}

export async function attempt<A, E>(operation: Effect.Effect<A, E>): Promise<Attempt<A>> {
  try {
    const exit = await Effect.runPromiseExit(operation);
    if (Exit.isSuccess(exit)) return { ok: true, value: exit.value };
    const failure = exit.cause.reasons.find((reason) => reason._tag === "Fail");
    const error = failure?._tag === "Fail" ? failure.error : null;
    return { ok: false, code: error instanceof RemoteControlPlaneError ? error.code : JSON.stringify(exit.cause) };
  } catch (error) {
    return { ok: false, code: `defect: ${String(error)}` };
  }
}

export async function hostKeyHandover(
  hostId: string,
  previous: HostKey,
  next: HostKey,
  issuedAt: number,
): Promise<HostKeyHandover> {
  const fields = { hostId, issuedAt, previousPublicKey: previous.pem, publicKey: next.pem };
  const statement = new TextEncoder().encode(hostKeyHandoverStatement(fields));
  return {
    ...fields,
    previousSignature: await sign(previous.privateKey, statement),
    signature: await sign(next.privateKey, statement),
  };
}
