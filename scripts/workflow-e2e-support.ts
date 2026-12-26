import assert from "node:assert/strict";
import type { WorkflowGraph, WorkflowNode, WorkflowRunDetail } from "@openbot/contracts/ipc";
import { runCauseEffect } from "../src/backend/effect-boundary";
import type { WorkflowsHandle } from "../src/backend/workflows/workflows";

export const node = (
  id: string,
  kind: WorkflowNode["kind"],
  x: number,
  fields: WorkflowNode["fields"],
): WorkflowNode => ({ id, kind, at: { x, y: 0 }, fields });

export async function workflowWith(workflows: WorkflowsHandle, title: string, graph: WorkflowGraph): Promise<string> {
  const created = await runCauseEffect(workflows.create({ title }));
  const saved = await runCauseEffect(
    workflows.saveGraph({ workflowId: created.summary.id, baseRevision: created.revision, graph }),
  );
  assert.ok(saved.ok);
  return created.summary.id;
}

export async function newestRun(
  workflows: WorkflowsHandle,
  workflowId: string,
  until: (run: WorkflowRunDetail) => boolean,
  timeoutMs = 5_000,
): Promise<WorkflowRunDetail> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const newest = (await runCauseEffect(workflows.runs({ workflowId, limit: 1 }))).runs[0];
    if (newest && until(newest)) return newest;
    if (Date.now() > deadline) throw new Error(`The run did not reach the state: ${JSON.stringify(newest?.run)}`);
    await new Promise((done) => setImmediate(done));
  }
}

export const ended = ({ run }: WorkflowRunDetail): boolean => run.status !== "running" && run.status !== "stopping";

export const stepOf = (detail: WorkflowRunDetail, nodeId: string) =>
  detail.steps.find((step) => step.nodeId === nodeId);
