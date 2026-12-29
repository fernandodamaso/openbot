import { STUDIO_SHARE_URL_LIMIT } from "../game-studio";
import { isDynamicRecord } from "../runtime-values";
import {
  STUDIO_ANSWER_LIMIT,
  STUDIO_ANSWER_NAME_LIMIT,
  STUDIO_ANSWERS_PER_PAGE,
  STUDIO_APP_PIECE_LIMIT,
  STUDIO_COPY_NAME_LIMIT,
  STUDIO_COPY_PROBLEMS,
} from "../studio-apps";
import {
  type AdminDecoder,
  adminRoute,
  boolean,
  count,
  fields,
  identifier,
  list,
  nullable,
  oneOf,
  string,
  variant,
} from "./admin-wire";

export const STUDIO_APPS_CAPABILITY = "studio-apps-v1";
export const STUDIO_APPS_ROUTE = "/v1/studio-app";

const answerName = string(STUDIO_ANSWER_NAME_LIMIT);
const answerText = string(STUDIO_ANSWER_LIMIT);
const answerFields: AdminDecoder = (value) => {
  if (!isDynamicRecord(value)) throw new Error("Invalid App Studio answer.");
  for (const name of Object.keys(value)) answerName(name);
  return Object.fromEntries(Object.entries(value).map(([name, text]) => [name, answerText(text)]));
};
const answer = fields({ id: identifier, at: count, form: identifier, test: boolean, fields: answerFields });

export const STUDIO_APPS_CODEC = adminRoute(
  variant({
    read: fields({ kind: oneOf("read"), agentId: identifier, from: count }),
    write: fields({
      kind: oneOf("write"),
      agentId: identifier,
      id: identifier,
      part: count,
      last: boolean,
      text: string(STUDIO_APP_PIECE_LIMIT),
    }),
    clear: fields({ kind: oneOf("clear"), agentId: identifier }),
    answers: fields({ kind: oneOf("answers"), agentId: identifier, from: count }),
    overview: fields({ kind: oneOf("overview"), agentId: identifier }),
    answer: fields({ kind: oneOf("answer"), agentId: identifier, form: identifier, fields: answerFields }),
    "clear-answers": fields({ kind: oneOf("clear-answers"), agentId: identifier }),
    remix: fields({ kind: oneOf("remix"), agentId: identifier, allow: nullable(boolean) }),
    copy: fields({ kind: oneOf("copy"), agentId: identifier, url: string(STUDIO_SHARE_URL_LIMIT) }),
  }),
  variant({
    saved: fields({
      kind: oneOf("saved"),
      text: string(STUDIO_APP_PIECE_LIMIT),
      next: nullable(count),
      revision: count,
    }),
    answers: fields({
      kind: oneOf("answers"),
      answers: list(answer, STUDIO_ANSWERS_PER_PAGE),
      next: nullable(count),
      total: count,
      stale: boolean,
    }),
    overview: fields({ kind: oneOf("overview"), answers: count, canChange: boolean }),
    remix: fields({ kind: oneOf("remix"), allowed: boolean }),
    copied: fields({ kind: oneOf("copied"), name: string(STUDIO_COPY_NAME_LIMIT) }),
    "not-copied": fields({ kind: oneOf("not-copied"), problem: oneOf(...STUDIO_COPY_PROBLEMS) }),
    written: fields({ kind: oneOf("written") }),
    again: fields({ kind: oneOf("again") }),
    full: fields({ kind: oneOf("full") }),
    unavailable: fields({ kind: oneOf("unavailable") }),
  }),
);
