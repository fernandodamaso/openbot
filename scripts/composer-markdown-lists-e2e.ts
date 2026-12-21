import assert from "node:assert/strict";
import { serializeChatTagReference } from "@openbot/contracts/chat-tag-references";
import type { Locator } from "playwright-core";
import { mentionDraft } from "../apps/mobile/src/features/chat/model/chat-mentions";
import { applyMarkdownListEdit, markdownListReturn } from "../apps/mobile/src/features/chat/model/composer-lists";
import { storybookCheck } from "./storybook-check";

interface Edit {
  before: string;
  after: string;
  caret?: number;
  undo?: string;
  redo?: string;
}

const changes: Record<string, Edit> = {};

async function selectionAtEndOfSecondLine(editor: Locator, text: string) {
  await editor.evaluate((host, prefix) => {
    const selection = host.ownerDocument.getSelection();
    const iter = host.ownerDocument.createNodeIterator(host, NodeFilter.SHOW_TEXT);
    let offset = prefix.length;
    for (let cursor = iter.nextNode(); cursor; cursor = iter.nextNode()) {
      const size = cursor.nodeValue?.length ?? 0;
      if (offset > size) {
        offset -= size;
        continue;
      }
      if (!selection) break;
      selection.collapse(cursor, offset);
      return;
    }
    throw new Error("Cannot select the end of the second item.");
  }, text.split("\n", 2).join("\n"));
  await editor.press("Shift+Enter");
}

async function editDesktop(editor: Locator, id: string, value: string, expected: string, caret: string) {
  await editor.fill(value);
  await selectionAtEndOfSecondLine(editor, value);
  const position = await editor.evaluate((host) => {
    const range = host.ownerDocument.getSelection()?.getRangeAt(0).cloneRange();
    if (!range) throw new Error("No insertion point.");
    range.setStart(host, 0);
    return range.toString().length;
  });
  const result: Edit = { before: value, after: await editor.innerText(), caret: position };
  changes[id] = result;
  assert.equal(result.after, expected, id);
  assert.equal(position, caret.length, id);
  await editor.press("ControlOrMeta+z");
  result.undo = await editor.innerText();
  assert.equal(result.undo, value, id);
  await editor.press("ControlOrMeta+Shift+z");
  result.redo = await editor.innerText();
  assert.equal(result.redo, expected, id);
}

async function reorderReferences(editor: Locator) {
  const opening = "1. salt\n2. flour\n3. ";
  await editor.evaluate((host, value) => {
    host.prepend(value);
    host.append("\n4. water");
  }, opening);
  const before = await editor.innerText();
  await selectionAtEndOfSecondLine(editor, opening);
  const after = await editor.innerText();
  changes.desktopReferences = { before, after };
  const labels = await editor.evaluate((host) => {
    const copy = host.cloneNode(true);
    if (!(copy instanceof HTMLElement)) throw new Error("An editor is required.");
    for (const token of copy.querySelectorAll("[data-attachment-reference-id]")) token.replaceWith("#");
    for (const br of copy.querySelectorAll("br")) br.replaceWith("\n");
    return copy.textContent;
  });
  assert.equal(labels, "1. salt\n2. flour\n3. \n4. # #\n5. water");
  const refs = editor.locator("[data-attachment-reference-id]");
  const ids = await refs.evaluateAll((tokens) =>
    tokens.map((token) => token.getAttribute("data-attachment-reference-id")),
  );
  assert.deepEqual(ids, ["draft-start-types", "draft-agents"]);
  const handled = await refs.first().evaluate((el) => {
    const event = new MouseEvent("click", { cancelable: true, bubbles: true });
    el.dispatchEvent(event);
    return event.defaultPrevented;
  });
  assert(handled);
}

function editPhone(empty: boolean) {
  const tag = serializeChatTagReference("agent", "Chief", "chief");
  const item = empty ? "" : "steps";
  const before = `1. plan\n2. ${item}\n3. ${tag}\n4. finish`;
  const visible = mentionDraft(before).text;
  const prefix = visible.split("\n", 2).join("\n");
  const at = prefix.length;
  const edit = markdownListReturn(visible, `${prefix}\n${visible.slice(at)}`, at);
  assert(edit);
  const after = applyMarkdownListEdit(before, visible, at, edit);
  changes[empty ? "mobileExitMention" : "mobileMention"] = { before, after };
  const expected = empty ? `1. plan\n\n2. ${tag}\n3. finish` : `1. plan\n2. steps\n3. \n4. ${tag}\n5. finish`;
  assert.equal(after, expected);
}

await storybookCheck("composer-markdown-lists-e2e", changes, async (browser, story) => {
  editPhone(true);
  editPhone(false);
  const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
  const editor = page.getByRole("textbox", { name: "Message Chief" });
  async function load(id: string) {
    await page.goto(story(`conversation-composereditor--${id}`));
    await editor.waitFor();
  }
  await load("long-multiline-draft");
  const list = "1. first\n2. next";
  const inserted = `${list}\n3. `;
  await editDesktop(editor, "sequential", `${list}\n3. third\n4. last`, `${inserted}\n4. third\n5. last`, inserted);
  await editDesktop(editor, "deliberateGap", `${list}\n7. last`, `${inserted}\n7. last`, inserted);
  await editDesktop(
    editor,
    "exitEmptyItem",
    "1. first\n2. \n3. next\n4. last",
    "1. first\n\n2. next\n3. last",
    "1. first\n",
  );
  await load("with-file-references");
  await reorderReferences(editor);
});
