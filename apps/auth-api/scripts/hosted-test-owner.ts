import type { DatabaseSync } from "node:sqlite";

export const HOSTED_TEST_OWNER = {
  id: "owner",
  email: "owner@example.test",
  name: null,
  avatarUrl: null,
  analyticsEnabled: null,
  chatColor: null,
};

export function insertHostedTestOwner(database: DatabaseSync): void {
  database
    .prepare("INSERT INTO users(id, identity_key, email, created_at, updated_at) VALUES (?, ?, ?, 1, 1)")
    .run(HOSTED_TEST_OWNER.id, `email:${HOSTED_TEST_OWNER.email}`, HOSTED_TEST_OWNER.email);
}
