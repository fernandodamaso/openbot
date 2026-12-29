import { readdir, rm } from "node:fs/promises";
import { basename, join } from "node:path";
import { isString } from "@openbot/contracts/runtime-values";
import { databaseRows } from "../database/database-rows";
import { openCodeDatabasePath, readOpenCodeDatabase } from "../opencode-usage";
import { openCodeDataDirectory } from "../process-confinement";
import type { SessionHistory } from "./provider-session-history";

export interface OpenCodeSessionOutput {
  databasePath: string;
  dataDirectory: string;
  projectId: string;
  names: ReadonlySet<string>;
}

const PROJECT_FOLDER = /^[\w-]+$/;
const SHELL_OUTPUT_FILE = /^sh_[0-9a-f]{12}\w*\.out$/;
const TOOL_OUTPUT_FILE = /^tool_[0-9a-f]{12}\w*(\.\w+)?$/;
const CUT_SHELL_OUTPUT = /full output saved to [^\n\]]*?(sh_[0-9a-f]{12}\w*\.out)/g;

const SESSION_TREE = `WITH RECURSIVE tree(id) AS (
  SELECT ? UNION SELECT child.id FROM session_v2 child JOIN tree ON child.parent_id = tree.id
)`;
const PROJECTS_QUERY = `${SESSION_TREE} SELECT DISTINCT project_id FROM session_v2 WHERE id IN (SELECT id FROM tree)`;
const OUTPUT_QUERY = `${SESSION_TREE} SELECT
  json_extract(data, '$.state.metadata.shellID') AS shell_id,
  json_extract(data, '$.state.metadata.outputPath') AS output_path,
  CASE WHEN json_extract(data, '$.name') = 'shell' AND json_extract(data, '$.state.metadata.truncated') = 1
    THEN json_extract(data, '$.state.content') END AS cut_content
  FROM session_part WHERE type = 'tool' AND session_id IN (SELECT id FROM tree)`;

export function readOpenCodeSessionOutput(session: SessionHistory): OpenCodeSessionOutput[] {
  const locations = new Map(
    session.environments.flatMap((environment) => {
      const databasePath = openCodeDatabasePath(environment);
      return databasePath ? [[databasePath, openCodeDataDirectory(environment)] as const] : [];
    }),
  );
  return [...locations].flatMap(([databasePath, dataDirectory]) => {
    try {
      return readOpenCodeDatabase(databasePath, (database) => {
        const projects = databaseRows(database.prepare(PROJECTS_QUERY).all(session.externalSessionId));
        if (projects.length === 0) return [];
        const names = new Set(
          databaseRows(database.prepare(OUTPUT_QUERY).all(session.externalSessionId)).flatMap((row) => [
            ...(isString(row.shell_id) ? [`${row.shell_id}.out`] : []),
            ...(isString(row.output_path) ? [basename(row.output_path)] : []),
            ...(isString(row.cut_content) ? cutShellOutput(row.cut_content) : []),
          ]),
        );
        return projects.flatMap(({ project_id: projectId }) =>
          isString(projectId) && PROJECT_FOLDER.test(projectId)
            ? [{ databasePath, dataDirectory, projectId, names }]
            : [],
        );
      });
    } catch {
      return [];
    }
  });
}

export async function deleteOpenCodeSessionOutput(outputs: readonly OpenCodeSessionOutput[]): Promise<number> {
  const paths = new Set<string>();
  for (const output of outputs) {
    const shellFolder = join(output.dataDirectory, "shell", output.projectId);
    const shellFiles = (await fileNames(shellFolder)).filter((name) => SHELL_OUTPUT_FILE.test(name));
    const wholeProject = projectHasNoSession(output);
    for (const name of shellFiles) if (wholeProject || output.names.has(name)) paths.add(join(shellFolder, name));
    for (const name of output.names)
      if (TOOL_OUTPUT_FILE.test(name)) paths.add(join(output.dataDirectory, "tool-output", name));
  }
  const removals = await Promise.allSettled([...paths].map((path) => rm(path, { force: true })));
  return removals.filter(({ status }) => status === "rejected").length;
}

function cutShellOutput(content: string): string[] {
  const names = new Set([...content.matchAll(CUT_SHELL_OUTPUT)].flatMap(([, name]) => (name ? [name] : [])));
  return names.size === 1 ? [...names] : [];
}

function projectHasNoSession({ databasePath, projectId }: OpenCodeSessionOutput): boolean {
  try {
    return readOpenCodeDatabase(
      databasePath,
      (database) => !database.prepare("SELECT 1 FROM session_v2 WHERE project_id = ? LIMIT 1").get(projectId),
    );
  } catch {
    return false;
  }
}

async function fileNames(folder: string): Promise<string[]> {
  return readdir(folder).catch(() => []);
}
