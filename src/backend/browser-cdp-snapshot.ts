import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import type { BrowserElement, BrowserSnapshot, BrowserTarget } from "@openbot/contracts/ipc";
import { isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { Effect, Fiber, Option } from "effect";
import {
  assertBeforeDeadline,
  automationContextId,
  axValue,
  type CdpResult,
  exceptionDescription,
  frameAutomationContextId,
  frameIds,
  isFrameGone,
  numberValue,
  recordValue,
  type SendCommand,
  skipGoneFrame,
  stringValue,
  textMatches,
} from "./browser-cdp-values";
import { browserFailure, browserSync } from "./browser-effects";

const MAX_SNAPSHOT_ELEMENTS = 200;
const MAX_SNAPSHOT_CANDIDATES = MAX_SNAPSHOT_ELEMENTS * 2;
const MAX_SCANNED_TEXT = 100_000;
const MAX_SNAPSHOT_TEXT = 20_000;
export const MAX_SNAPSHOT_SCANNED_NODES = 10_000;
const MAX_AX_DOM_ELEMENTS = 10_000;
const RESOLUTION_CHUNK_SIZE = 50;
const VIEWPORT_RECOVERY_NODES = 4_000;
const CONTROL_BUDGET_BACKSTOP_MS = 500;
export const MAX_TARGET_CANDIDATES = 5;
const MAX_CANDIDATE_TEXT = 120;
const MAX_CANDIDATE_ITEM_TEXT = 200;
const MAX_CANDIDATE_PEERS = 500;
const MAX_SNAPSHOT_ELEMENT_VALUE = 2_000;
const MAX_FRAME_DOCUMENTS = 12;
const MAX_SERIALIZED_SNAPSHOT_BYTES = 128 * 1024;
const MAX_HIDDEN_FILE_INPUTS = 10;
const MAX_HIDDEN_SECRET_FIELDS = 10;
const HIDDEN_SECRET_FIELD_STATE = "hidden:submit_secret only";
export const SNAPSHOT_ELEMENTS_INCOMPLETE_NOTE =
  "The page is too large to list all of its elements in time, so this element list is incomplete. To use an element that is not in the list, use a css target, or read the part of the page that you need with evaluate.";
export const SNAPSHOT_OVERLAY_KEPT_NOTE =
  "The page has more elements than this list can hold. The list keeps the open menu, list or dialog, so some other elements are not listed. To use one of them, use a css target, or close the menu or dialog when you do not need it.";
export const SNAPSHOT_EMPTY_PAGE_NOTE =
  "The page shows no text and no controls. It can still be drawing its content, show only pictures, or be empty on purpose. Before you decide that it failed or that a sign-in is missing, take a screenshot to see it, or wait for its text or a control with wait_for.";
type HiddenSubtreeRule = "strict" | "drawn" | "drawn-usable";
type SnapshotPassKind = "strict" | "drawn" | "hidden-overlays";
export type HiddenInputUse = "upload" | "secret";
const HIDDEN_OVERLAY_TEXT_LABEL = "Dialog marked aria-hidden:";
const HIDDEN_OVERLAY_STATE = "aria-hidden:true";

const OVERSIZED_DOM_PROBE = `(() => {
  const walker = document.createTreeWalker(document, NodeFilter.SHOW_ELEMENT);
  let count = 0;
  while (walker.nextNode()) {
    count += 1;
    if (count > ${MAX_AX_DOM_ELEMENTS}) return true;
  }
  return false;
})()`;

const VIEWPORT_PROBE_HELPERS = `const deepElementFromPoint = (x, y) => {
  let hit = document.elementFromPoint(x, y);
  while (hit?.shadowRoot) {
    const inner = hit.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === hit) break;
    hit = inner;
  }
  return hit;
};
const viewportPointHits = (points) => {
  const view = document.defaultView;
  const width = view?.innerWidth ?? 0;
  const height = view?.innerHeight ?? 0;
  if (width <= 0 || height <= 0) return [];
  const hits = [];
  for (const [fx, fy] of points) {
    const x = Math.min(width - 1, Math.max(0, Math.floor(width * fx)));
    const y = Math.min(height - 1, Math.max(0, Math.floor(height * fy)));
    const hit = deepElementFromPoint(x, y);
    if (hit) hits.push(hit);
  }
  return hits;
};
const bodyEdgeChildren = (count = 50) => {
  const children = document.body?.children;
  if (!children) return [];
  const result = [];
  const total = children.length;
  const headEnd = Math.min(count, total);
  for (let i = 0; i < headEnd; i += 1) result.push(children[i]);
  for (let i = Math.max(headEnd, total - count); i < total; i += 1) result.push(children[i]);
  return result;
};`;

const VIEWPORT_HIT_ROOTS_HELPER = `const viewportHitRoots = (visitedElements) => {
  ${VIEWPORT_PROBE_HELPERS}
  const view = document.defaultView;
  const width = view?.innerWidth ?? 0;
  const height = view?.innerHeight ?? 0;
  if (width <= 0 || height <= 0) return [];
  const points = [[0.5, 0.5], [0.5, 0.12], [0.5, 0.88], [0.2, 0.5], [0.8, 0.5]];
  const intersects = (element) => {
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.right > 0 && rect.top < height && rect.left < width;
  };
  const hasLargeSibling = (parent, current) => {
    for (const child of parent.children) {
      if (child === current) continue;
      if (child.childElementCount > 40 || child.scrollHeight > height * 2.5) return true;
    }
    return false;
  };
  const climb = (hit) => {
    let node = hit;
    while (node && node.parentElement && node.parentElement !== document.body && node.parentElement !== document.documentElement) {
      const parent = node.parentElement;
      if (visitedElements.has(parent) || parent.childElementCount > 40) break;
      if (parent.scrollHeight > height * 2.5 || parent.getBoundingClientRect().height > height * 2.5) break;
      if (hasLargeSibling(parent, node)) break;
      node = parent;
    }
    return node;
  };
  const allHits = viewportPointHits(points);
  const raw = new Set();
  for (const hit of allHits) {
    if (hit === document.documentElement || hit === document.body || visitedElements.has(hit)) continue;
    const root = climb(hit);
    if (root && root !== document.documentElement && root !== document.body && !visitedElements.has(root)) raw.add(root);
  }
  const expanded = new Set(raw);
  const checkedAncestors = new Set();
  const containsAnyHit = (node) => allHits.some((hit) => node.contains(hit));
  let siblingSteps = 0;
  const addIntersectingSiblings = (origin, requireIntersectionBreak) => {
    let inspected = 0;
    for (let prev = origin.previousElementSibling; prev && siblingSteps < 80; prev = prev.previousElementSibling) {
      if (!requireIntersectionBreak && ++inspected > 40) break;
      if (!intersects(prev)) {
        if (requireIntersectionBreak) break;
        continue;
      }
      if (!visitedElements.has(prev) && !expanded.has(prev) && !containsAnyHit(prev)) {
        expanded.add(prev);
        siblingSteps += 1;
      }
    }
    inspected = 0;
    for (let next = origin.nextElementSibling; next && siblingSteps < 80; next = next.nextElementSibling) {
      if (!requireIntersectionBreak && ++inspected > 40) break;
      if (!intersects(next)) {
        if (requireIntersectionBreak) break;
        continue;
      }
      if (!visitedElements.has(next) && !expanded.has(next) && !containsAnyHit(next)) {
        expanded.add(next);
        siblingSteps += 1;
      }
    }
  };
  for (const root of raw) {
    if (siblingSteps >= 80) break;
    addIntersectingSiblings(root, true);
  }
  for (const hit of allHits) {
    if (siblingSteps >= 80) break;
    for (
      let ancestor = hit;
      ancestor && ancestor !== document.body && ancestor !== document.documentElement && siblingSteps < 80;
      ancestor = ancestor.parentElement
    ) {
      if (checkedAncestors.has(ancestor)) break;
      checkedAncestors.add(ancestor);
      if (visitedElements.has(ancestor) || ancestor !== hit) addIntersectingSiblings(ancestor, false);
    }
  }
  const ordered = [...expanded].sort((left, right) => {
    if (left === right) return 0;
    const position = left.compareDocumentPosition(right);
    if (position & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
    if (position & Node.DOCUMENT_POSITION_PRECEDING) return 1;
    return 0;
  });
  const kept = [];
  for (const root of ordered) {
    if (kept.some((other) => other.contains(root))) continue;
    kept.push(root);
  }
  return kept;
};`;

const HIDDEN_OVERLAY_ROOTS = `(() => {
  ${VIEWPORT_PROBE_HELPERS}
  const selector = '[role~="dialog" i], [role~="alertdialog" i], [aria-modal="true" i], dialog[open]';
  const matchesOverlay = node => {
    try { return node.matches(selector + ', [popover]:popover-open'); } catch { return node.matches(selector); }
  };
  const view = document.defaultView;
  const width = view?.innerWidth ?? 0;
  const height = view?.innerHeight ?? 0;
  let found;
  if (${OVERSIZED_DOM_PROBE}) {
    const candidates = new Set();
    const collectAncestors = start => {
      for (let node = start; node && node !== document.body && node !== document.documentElement; ) {
        if (node.nodeType === 1 && matchesOverlay(node)) candidates.add(node);
        const parent = node.parentElement;
        if (parent) { node = parent; continue; }
        const root = node.getRootNode?.();
        node = root?.nodeType === 11 ? root.host : null;
      }
    };
    let active = document.activeElement;
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
    collectAncestors(active);
    for (const child of bodyEdgeChildren(50)) {
      if (matchesOverlay(child)) candidates.add(child);
    }
    const points = [[0.5, 0.5], [0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]];
    for (const hit of viewportPointHits(points)) collectAncestors(hit);
    found = [...candidates];
  } else {
    try { found = document.querySelectorAll(selector + ', [popover]:popover-open'); } catch { found = document.querySelectorAll(selector); }
  }
  const overlays = [];
  for (const node of found) {
    if (overlays.some(overlay => overlay.contains(node))) continue;
    if (!node.closest('[aria-hidden="true" i]') || node.closest('[inert]')) continue;
    if (typeof node.checkVisibility === 'function' && !node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
    const box = [...node.getClientRects()].find(rect => rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.right > 0 && rect.top < height && rect.left < width);
    if (!box) continue;
    const left = Math.max(box.left, 0);
    const top = Math.max(box.top, 0);
    const spanX = Math.min(box.right, width) - left;
    const spanY = Math.min(box.bottom, height) - top;
    const points = [[0.5, 0.5], [0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]];
    const onTop = points.some(([x, y]) => {
      const hit = document.elementFromPoint(left + spanX * x, top + spanY * y);
      return !!hit && node.contains(hit);
    });
    if (onTop) overlays.push(node);
  }
  return overlays;
})()`;

function passRoots(pass: SnapshotPassKind): string {
  return pass === "hidden-overlays" ? HIDDEN_OVERLAY_ROOTS : "[document]";
}

const SVG_RESOURCE_TAGS = [
  "clipPath",
  "defs",
  "filter",
  "linearGradient",
  "marker",
  "mask",
  "pattern",
  "radialGradient",
  "symbol",
];

const SCAN_STATE = `let scanned = 0; let veiledRoom = ${MAX_SNAPSHOT_SCANNED_NODES}; const veiled = new Set();`;

function skipHiddenSubtrees(rule: HiddenSubtreeRule, shadowRootQueue = "roots", onHidden?: string): string {
  const strict = rule === "strict";
  const hiddenHook = onHidden ? `${onHidden}(node);` : "";
  return `{ acceptNode: node => {
  if (node.nodeType !== 1) {
    const parent = node.parentNode;
    return veiled.has(parent?.nodeType === 11 ? parent.host : parent) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
  }
  if (scanned >= ${MAX_SNAPSHOT_SCANNED_NODES}) return NodeFilter.FILTER_ACCEPT;
  let hidden = node.namespaceURI === 'http://www.w3.org/2000/svg' && ${JSON.stringify(SVG_RESOURCE_TAGS)}.includes(node.localName);
  hidden ||= (${rule !== "drawn"} && Element.prototype.hasAttribute.call(node, 'inert')) || (${strict} && String(node.getAttribute('aria-hidden')).toLowerCase() === 'true');
  if (!hidden) {
    const style = node.ownerDocument.defaultView?.getComputedStyle(node);
    hidden = !style || style.display === 'none' || style.contentVisibility === 'hidden' || (${strict} && style.opacity === '0');
    if (!hidden && (style.visibility === 'hidden' || style.visibility === 'collapse')) {
      let blockSize = 0;
      if (!veiled.has(node.parentNode)) {
        blockSize = 1;
        const subWalker = node.ownerDocument.createTreeWalker(node, NodeFilter.SHOW_ELEMENT);
        while (blockSize <= veiledRoom && subWalker.nextNode()) blockSize += 1;
      }
      hidden = blockSize > veiledRoom;
      if (!hidden) {
        veiledRoom -= blockSize;
        veiled.add(node);
        ${hiddenHook}
        if (node.shadowRoot) ${shadowRootQueue}.push(node.shadowRoot);
        return NodeFilter.FILTER_SKIP;
      }
    }
  }
  if (hidden) {
    ${hiddenHook}
    if (!veiled.has(node.parentNode)) scanned++;
    return NodeFilter.FILTER_REJECT;
  }
  return NodeFilter.FILTER_ACCEPT;
} }`;
}

const SKIP_HIDDEN_SUBTREES = skipHiddenSubtrees("strict");

export const ELEMENT_TEXT_EXPRESSION = String.raw`String(hiddenInputUse(this) ? [...(this.labels ?? [])].map(label => label.innerText ?? label.textContent ?? '').join(' ') || (this.type === 'file' ? '' : this.name) : this.innerText ?? this.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 500)`;

export function elementRules(strict: boolean): string {
  return `const hidesSubtree = node => {
      if (Element.prototype.hasAttribute.call(node, 'inert')) return true;
      const style = node.ownerDocument.defaultView?.getComputedStyle(node);
      return !style || style.display === 'none' || style.contentVisibility === 'hidden';
    };
    const isVeiled = node => ['hidden', 'collapse'].includes(node.ownerDocument.defaultView?.getComputedStyle(node).visibility);
    const unusable = node => hidesSubtree(node) || isVeiled(node);
    const concealed = node => String(Element.prototype.getAttribute.call(node, 'aria-hidden')).toLowerCase() === 'true' || node.ownerDocument.defaultView?.getComputedStyle(node).opacity === '0';
    const hides = node => unusable(node) || (${strict} && concealed(node));
    const parentElementGetter = Object.getOwnPropertyDescriptor(Node.prototype, 'parentElement').get;
    const parentOf = node => {
      const parent = parentElementGetter.call(node);
      if (parent) return parent;
      const root = Node.prototype.getRootNode.call(node);
      return root?.nodeType === Node.DOCUMENT_FRAGMENT_NODE ? root.host : null;
    };
    const ancestorsShown = node => {
      for (let element = parentOf(node); element; element = parentOf(element)) if (hidesSubtree(element) || (${strict} && concealed(element))) return false;
      return true;
    };
    const parentVeiled = node => {
      const parent = parentOf(node);
      return !!parent && isVeiled(parent);
    };
    const modalPresence = new WeakMap();
    const outsideModal = node => {
      const doc = node.ownerDocument;
      let hasModal = modalPresence.get(doc);
      if (hasModal === undefined) {
        hasModal = !!doc.querySelector(':modal');
        modalPresence.set(doc, hasModal);
      }
      if (!hasModal) return false;
      for (let element = node; element; element = parentOf(element)) if (Element.prototype.matches.call(element, ':modal')) return false;
      return true;
    };
    const holdsOnlyField = (node, field) => {
      const text = String(node.textContent).trim();
      const labels = [...(field.labels ?? [])].map(label => label.textContent.trim());
      return (!text || labels.includes(text)) && Element.prototype.querySelectorAll.call(node, 'input:not([type="hidden"]), button, select, textarea, a, [role="button"]').length === 1;
    };
    const concealedSecretField = node => {
      if (node.localName !== 'input' || !['password', 'text', 'tel', 'number'].includes(node.type) || node.disabled || node.readOnly) return false;
      if (node.getAttribute('role') === 'combobox' || node.getClientRects().length === 0) return false;
      let found = false;
      for (let element = node; element; element = parentOf(element)) {
        if (unusable(element)) return false;
        if (!concealed(element)) continue;
        if (element !== node && !holdsOnlyField(element, node)) return false;
        found = true;
      }
      if (!found || outsideModal(node)) return false;
      return true;
    };
    const hiddenInputUse = node => {
      if (node.localName === 'input' && node.type === 'file') return hides(node) ? 'upload' : null;
      return ${strict} && concealedSecretField(node) ? 'secret' : null;
    };`;
}

export function hiddenInputUse(value: unknown): HiddenInputUse | null {
  return value === "upload" || value === "secret" ? value : null;
}

function domControlMetadataHelpers(strict: boolean): string {
  return `${elementRules(strict)}
    const cleanText = (value) => String(value ?? '').replace(/\\s+/g, ' ').trim();
    const isTextSecurityMasked = (node) => {
      const security = node.ownerDocument?.defaultView?.getComputedStyle(node)?.getPropertyValue('-webkit-text-security') || '';
      return security !== '' && security !== 'none';
    };
    const lookupById = (node, id) => {
      if (!id) return null;
      const root = node.getRootNode?.();
      if (root && typeof root.getElementById === 'function') return root.getElementById(id);
      return node.ownerDocument?.getElementById(id) ?? null;
    };
    const refIdsText = (node, attr) => {
      const raw = node.getAttribute?.(attr);
      if (!raw) return '';
      const seenIds = new Set();
      const parts = [];
      for (const id of raw.trim().split(/\\s+/)) {
        if (!id || seenIds.has(id)) continue;
        seenIds.add(id);
        const target = lookupById(node, id);
        if (!target) continue;
        const text = cleanText(target.innerText) || cleanText(target.textContent);
        if (text) parts.push(text);
      }
      return parts.join(' ');
    };
    const domRoleOf = (node) => {
      const explicit = (node.getAttribute?.('role') || '').trim().split(/\\s+/)[0].toLowerCase();
      if (explicit && explicit !== 'none' && explicit !== 'presentation') return explicit;
      if (explicit === 'none' || explicit === 'presentation') return '';
      const tag = node.localName;
      if (tag === 'button' || tag === 'summary') return 'button';
      if (tag === 'a' && node.hasAttribute('href')) return 'link';
      if (tag === 'select') return node.multiple || node.size > 1 ? 'listbox' : 'combobox';
      if (tag === 'textarea' || node.isContentEditable) return 'textbox';
      if (tag !== 'input') return '';
      const type = (node.type || 'text').toLowerCase();
      if (type === 'checkbox') return 'checkbox';
      if (type === 'radio') return 'radio';
      if (type === 'range') return 'slider';
      if (type === 'number') return 'spinbutton';
      if (type === 'search') return 'searchbox';
      if (type === 'button' || type === 'submit' || type === 'reset' || type === 'image' || type === 'file') return 'button';
      return 'textbox';
    };
    const labelPresence = new WeakMap();
    const rootHasLabels = (root) => {
      if (!root) return false;
      let present = labelPresence.get(root);
      if (present === undefined) {
        present =
          typeof root.getElementsByTagName === 'function'
            ? root.getElementsByTagName('label').length > 0
            : typeof root.querySelector === 'function'
              ? root.querySelector('label') !== null
              : false;
        labelPresence.set(root, present);
      }
      return present;
    };
    const domLabelsText = (node) => {
      const wrapping = node.closest?.('label');
      if (!wrapping && !node.id) return '';
      if (!wrapping) {
        const root = node.getRootNode?.() ?? node.ownerDocument;
        if (!rootHasLabels(root)) return '';
      }
      const labels = node.labels;
      if (labels && labels.length > 0) {
        return [...labels]
          .map((label) => cleanText(label.innerText) || cleanText(label.textContent))
          .filter(Boolean)
          .join(' ');
      }
      return wrapping ? cleanText(wrapping.innerText) || cleanText(wrapping.textContent) : '';
    };
    const domVisibleTextOf = (node, hiddenUse) => {
      if (hiddenUse) return cleanText(domLabelsText(node) || (node.type === 'file' ? '' : node.name)).slice(0, 500);
      if (isTextSecurityMasked(node)) return '';
      return cleanText(node.innerText ?? node.textContent ?? '').slice(0, 500);
    };
    const domNameOf = (node, role, visibleText, hiddenUse) => {
      const labelledBy = refIdsText(node, 'aria-labelledby');
      if (labelledBy) return labelledBy.slice(0, 500);
      const ariaLabel = cleanText(node.getAttribute?.('aria-label'));
      if (ariaLabel) return ariaLabel.slice(0, 500);
      const labels = domLabelsText(node);
      if (labels) return labels.slice(0, 500);
      const tag = node.localName;
      if (tag === 'input') {
        const type = (node.type || 'text').toLowerCase();
        if (type === 'image') return cleanText(node.getAttribute('alt') || node.value || node.getAttribute('title')).slice(0, 500);
        if (type === 'button' || type === 'submit' || type === 'reset') {
          const buttonLabel = cleanText(node.value || (type === 'submit' ? 'Submit' : type === 'reset' ? 'Reset' : ''));
          if (buttonLabel) return buttonLabel.slice(0, 500);
        }
        if (hiddenUse) return visibleText.slice(0, 500);
        return cleanText(node.getAttribute('placeholder') || node.getAttribute('title')).slice(0, 500);
      }
      if (tag === 'textarea' || tag === 'select') {
        return cleanText(node.getAttribute('placeholder') || node.getAttribute('title')).slice(0, 500);
      }
      if (
        node.isContentEditable ||
        ['textbox', 'searchbox', 'combobox', 'listbox', 'slider', 'spinbutton'].includes(role)
      ) {
        return cleanText(node.getAttribute?.('placeholder') || node.getAttribute?.('title')).slice(0, 500);
      }
      if (visibleText) return visibleText.slice(0, 500);
      if (node.childElementCount <= 10) {
        const child = node.querySelector?.('img[alt], [aria-label]');
        const childLabel = child ? cleanText(child.getAttribute('alt') || child.getAttribute('aria-label')) : '';
        if (childLabel) return childLabel.slice(0, 500);
      }
      return cleanText(node.getAttribute?.('placeholder') || node.getAttribute?.('title')).slice(0, 500);
    };
    const domDescriptionOf = (node) =>
      (refIdsText(node, 'aria-describedby') || cleanText(node.getAttribute?.('aria-description'))).slice(0, 500);
    const domValueOf = (node) => {
      const tag = node.localName;
      if (tag === 'input') {
        const type = (node.type || 'text').toLowerCase();
        if (['checkbox', 'radio', 'button', 'submit', 'reset', 'image', 'file'].includes(type)) return null;
        const raw = String(node.value ?? '');
        if (!raw) return null;
        if (type === 'password' || isTextSecurityMasked(node)) {
          return '\\u2022'.repeat(Math.min(raw.length, ${MAX_SNAPSHOT_ELEMENT_VALUE}));
        }
        return raw.slice(0, ${MAX_SNAPSHOT_ELEMENT_VALUE});
      }
      if (tag === 'textarea') {
        const raw = String(node.value ?? '');
        if (!raw) return null;
        if (isTextSecurityMasked(node)) {
          return '\\u2022'.repeat(Math.min(raw.length, ${MAX_SNAPSHOT_ELEMENT_VALUE}));
        }
        return raw.slice(0, ${MAX_SNAPSHOT_ELEMENT_VALUE});
      }
      if (tag === 'select') {
        const raw = cleanText(node.selectedOptions?.[0]?.textContent ?? node.value);
        return raw ? raw.slice(0, ${MAX_SNAPSHOT_ELEMENT_VALUE}) : null;
      }
      if (node.isContentEditable) {
        const raw = cleanText(node.innerText ?? node.textContent);
        if (!raw) return null;
        if (isTextSecurityMasked(node)) {
          return '\\u2022'.repeat(Math.min(raw.length, ${MAX_SNAPSHOT_ELEMENT_VALUE}));
        }
        return raw.slice(0, ${MAX_SNAPSHOT_ELEMENT_VALUE});
      }
      const ariaValue = node.getAttribute?.('aria-valuetext') ?? node.getAttribute?.('aria-valuenow');
      return ariaValue ? String(ariaValue).slice(0, ${MAX_SNAPSHOT_ELEMENT_VALUE}) : null;
    };
    const domStatesOf = (node) => {
      const states = [];
      const tag = node.localName;
      const type = tag === 'input' ? (node.type || 'text').toLowerCase() : '';
      const attrLower = (name) => String(node.getAttribute?.(name) ?? '').trim().toLowerCase();
      if (tag === 'input' && (type === 'checkbox' || type === 'radio')) {
        states.push('checked:' + (node.indeterminate ? 'mixed' : String(Boolean(node.checked))));
      } else {
        const checked = attrLower('aria-checked');
        if (checked === 'true' || checked === 'false' || checked === 'mixed') states.push('checked:' + checked);
      }
      if (node.disabled === true || attrLower('aria-disabled') === 'true' || Boolean(node.matches?.(':disabled'))) {
        states.push('disabled:true');
      }
      const expanded = attrLower('aria-expanded');
      if (expanded === 'true' || expanded === 'false') {
        states.push('expanded:' + expanded);
      } else if (tag === 'summary' && node.parentElement?.localName === 'details') {
        states.push('expanded:' + String(Boolean(node.parentElement.open)));
      }
      if (node.getRootNode?.()?.activeElement === node) {
        states.push('focused:true');
      }
      const pressed = attrLower('aria-pressed');
      if (pressed === 'true' || pressed === 'false' || pressed === 'mixed') {
        states.push('pressed:' + pressed);
      }
      if (node.readOnly === true || attrLower('aria-readonly') === 'true') {
        states.push('readonly:true');
      }
      if (node.required === true || attrLower('aria-required') === 'true') {
        states.push('required:true');
      }
      const selected = attrLower('aria-selected');
      if (selected === 'true' || selected === 'false') {
        states.push('selected:' + selected);
      } else if (tag === 'option') {
        states.push('selected:' + String(Boolean(node.selected)));
      }
      return states;
    };`;
}

export function domControlIdentityScript(strict: boolean): string {
  return `function() {
    if (this.nodeType !== 1 || !this.isConnected) return null;
    ${domControlMetadataHelpers(strict)}
    const hiddenUse = hiddenInputUse(this);
    if (hiddenUse === 'secret') {
      const role = domRoleOf(this);
      const visibleText = domVisibleTextOf(this, 'secret');
      return { role, name: domNameOf(this, role, visibleText, 'secret'), visibleText, hiddenInput: 'secret' };
    }
    if (!ancestorsShown(this)) return null;
    const visible = this.getClientRects().length > 0 && !hides(this);
    if (!visible && (outsideModal(this) || parentVeiled(this) || this.localName !== 'input' || this.type !== 'file' || this.disabled)) return null;
    const effectiveHidden = visible ? null : 'upload';
    const role = domRoleOf(this);
    const visibleText = domVisibleTextOf(this, effectiveHidden);
    return { role, name: domNameOf(this, role, visibleText, effectiveHidden), visibleText, hiddenInput: effectiveHidden };
  }`;
}

const ACTIONABLE_ROLES = new Set([
  "button",
  "checkbox",
  "combobox",
  "link",
  "listbox",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "option",
  "radio",
  "searchbox",
  "slider",
  "spinbutton",
  "switch",
  "tab",
  "textbox",
  "treeitem",
]);

export interface TargetRecord {
  backendNodeId: number;
  targetId?: string | undefined;
  element: BrowserElement;
  visibleText: string;
  drawnOnly?: true;
  domOnly?: true;
  hiddenSecretField?: true;
  ownFrame?: true;
  unchangedSince?: number;
}

const NESTED_FRAME_READ_MS = 1_000;

export interface SnapshotTarget {
  sessionId?: string;
  targetId?: string;
  url?: string;
}

export interface SemanticMatch {
  backendNodeId: number;
  sessionId?: string | undefined;
  targetId?: string | undefined;
  role: string;
  name: string;
}

export const collectBoundedSnapshot = Effect.fn("Browser.collectBoundedSnapshot")(function* (
  send: SendCommand,
  captures: SnapshotTarget[],
  revision: number,
  includeText: boolean,
  deadline?: number,
  controlDeadline?: number,
  listSecretFields = false,
  mainContextId?: number,
) {
  const strict = yield* collectSnapshotPass(
    send,
    captures,
    revision,
    includeText,
    false,
    deadline,
    controlDeadline,
    listSecretFields,
    mainContextId,
  );
  if (!includeText || strict.controlsIncomplete || strict.hasPageContent) return { ...strict, fallback: false };
  return {
    ...(yield* collectSnapshotPass(
      send,
      captures,
      revision,
      includeText,
      true,
      deadline,
      controlDeadline,
      false,
      mainContextId,
    )),
    fallback: true,
  };
});

const withinControlBudget = Effect.fn("Browser.withinControlBudget")(function* <A, E>(
  collect: Effect.Effect<A, E>,
  controlDeadline: number | undefined,
) {
  if (controlDeadline === undefined) return Option.some(yield* collect);
  const remaining = controlDeadline - Date.now();
  if (remaining <= 0) return Option.none<A>();
  const collecting = yield* Effect.forkDetach(collect, { startImmediately: true });
  const collected = yield* Fiber.join(collecting).pipe(
    Effect.timeoutOption(remaining),
    Effect.onInterrupt(() => Effect.sync(() => collecting.interruptUnsafe())),
  );
  if (Option.isNone(collected)) collecting.interruptUnsafe();
  return collected;
});

export const readNestedFrame = <A, E>(read: Effect.Effect<A, E>) =>
  Effect.suspend(() => withinControlBudget(read, Date.now() + NESTED_FRAME_READ_MS)).pipe(
    Effect.orElseSucceed(() => Option.none<A>()),
  );

type CollectedSnapshot = Effect.Success<ReturnType<typeof collectBoundedSnapshot>>;

export function withNestedFrames(page: CollectedSnapshot, frames: readonly CollectedSnapshot[]): CollectedSnapshot {
  const reads = [page, ...frames];
  const nestedElements = frames.flatMap((frame) => frame.elements);
  const nestedRoom = Math.max(0, MAX_SNAPSHOT_ELEMENTS - page.pageElementCount);
  const text = reads
    .map((read) => read.text)
    .filter(Boolean)
    .join(" ");
  return {
    ...page,
    targets: new Map(reads.flatMap((read) => [...read.targets])),
    elements: [...page.elements, ...nestedElements.slice(0, nestedRoom)],
    text: text.slice(0, MAX_SNAPSHOT_TEXT),
    truncated:
      reads.some((read) => read.truncated) || nestedElements.length > nestedRoom || text.length > MAX_SNAPSHOT_TEXT,
    keep: {
      refs: new Set(reads.flatMap((read) => [...read.keep.refs])),
      note: reads.find((read) => read.keep.note)?.keep.note,
    },
  };
}

const collectSnapshotPass = Effect.fn("Browser.collectSnapshotPass")(function* (
  send: SendCommand,
  captures: SnapshotTarget[],
  revision: number,
  includeText: boolean,
  drawnOnly: boolean,
  deadline?: number,
  controlDeadline?: number,
  listSecretFields = false,
  mainContextId?: number,
) {
  const targets = new Map<string, TargetRecord>();
  const elements: BrowserElement[] = [];
  const textParts: string[] = [];
  let textLength = 0;
  let hasVisualSurface = false;
  let hasFrame = captures.length > 1;
  let hasRoot = true;
  let truncated = false;
  let controlsIncomplete = false;
  let overlayMoves = false;
  let hasOverlayControl = false;
  const keptRefs = new Set<string>();
  const documents: Array<{ capture: SnapshotTarget; contextId?: number | undefined; ownFrame?: true }> = [];
  let frameBudget = MAX_FRAME_DOCUMENTS;
  for (const capture of captures) {
    documents.push({ capture, contextId: capture.sessionId === undefined ? mainContextId : undefined });
    const frames = yield* frameDocumentContexts(send, capture.sessionId, frameBudget).pipe(
      Effect.catch(() => Effect.succeed([])),
    );
    frameBudget -= frames.length;
    documents.push(...frames.map((contextId) => ({ capture, contextId, ownFrame: true as const })));
  }
  let hasPageContent = false;
  let pageElementCount = 0;
  const passes: SnapshotPassKind[] = drawnOnly ? ["drawn"] : ["hidden-overlays", "strict"];
  for (const { capture, contextId, ownFrame } of documents) {
    for (const pass of passes) {
      yield* browserSync(() => assertBeforeDeadline(deadline));
      const overlayPass = pass === "hidden-overlays";
      let hasOverlays = true;
      if (includeText) {
        const label = overlayPass ? `${HIDDEN_OVERLAY_TEXT_LABEL} ` : "";
        const remainingText = Math.max(0, MAX_SNAPSHOT_TEXT - textLength - label.length);
        const summary = yield* collectPageSummaryEffect(send, capture.sessionId, remainingText, pass, contextId).pipe(
          Effect.catch(() => Effect.succeed(null)),
        );
        if (summary) {
          if (summary.text) {
            textParts.push(`${label}${summary.text}`);
            textLength += label.length + summary.text.length;
            if (!overlayPass) hasPageContent = true;
          }
          truncated ||= summary.truncated;
          hasVisualSurface ||= summary.hasVisualSurface;
          hasFrame ||= summary.hasFrame;
          hasOverlays = summary.roots > 0;
          if (!overlayPass && !capture.sessionId && !ownFrame) hasRoot = summary.hasRoot;
        }
      }
      const remainingElements = MAX_SNAPSHOT_ELEMENTS - pageElementCount;
      if (remainingElements <= 0 || !hasOverlays) continue;
      const collected = yield* withinControlBudget(
        (capture.sessionId || ownFrame) && deadline === undefined
          ? collectActionableNodesEffect(
              send,
              capture,
              remainingElements,
              pass,
              undefined,
              contextId,
              listSecretFields,
              controlDeadline,
            ).pipe(
              Effect.catch(() => Effect.succeed({ nodes: [], overlayMoves: false, domOnly: false, incomplete: false })),
            )
          : collectActionableNodesEffect(
              send,
              capture,
              remainingElements,
              pass,
              deadline,
              contextId,
              listSecretFields,
              controlDeadline,
            ),
        controlDeadline === undefined ? undefined : controlDeadline + CONTROL_BUDGET_BACKSTOP_MS,
      );
      if (Option.isNone(collected)) {
        controlsIncomplete = true;
        break;
      }
      if (!overlayPass && collected.value.nodes.some((candidate) => !candidate.hiddenInput)) hasPageContent = true;
      overlayMoves ||= collected.value.overlayMoves;
      for (const candidate of collected.value.nodes) {
        const ref = `${revision}:${capture.targetId ?? "main"}:${candidate.backendNodeId}`;
        if (targets.has(ref)) continue;
        const states = candidate.domStates
          ? [...candidate.domStates]
          : (Array.isArray(candidate.ax.properties) ? candidate.ax.properties.filter(isDynamicRecord) : [])
              .filter((property) =>
                ["checked", "disabled", "expanded", "focused", "pressed", "readonly", "required", "selected"].includes(
                  stringValue(property.name),
                ),
              )
              .map((property) => `${stringValue(property.name)}:${axValue(property.value)}`);
        if (overlayPass) states.push(HIDDEN_OVERLAY_STATE);
        if (candidate.hiddenInput === "secret") states.push(HIDDEN_SECRET_FIELD_STATE);
        const frameId = stringValue(candidate.node.frameId) || capture.targetId || "";
        const description =
          candidate.domDescription !== undefined
            ? candidate.domDescription.slice(0, 500)
            : axValue(candidate.ax.description).slice(0, 500);
        const rawValue =
          candidate.domValue !== undefined
            ? (candidate.domValue ?? "")
            : (candidate.rangeValue ?? axValue(candidate.ax.value));
        const element: BrowserElement = {
          ref,
          role: candidate.role,
          name: candidate.name,
          description,
          tag: (stringValue(candidate.node.localName) || stringValue(candidate.node.nodeName)).toLowerCase(),
          value: rawValue.slice(0, MAX_SNAPSHOT_ELEMENT_VALUE) || null,
          states,
          disabled: states.includes("disabled:true"),
          bounds: null,
          frame: frameId ? { id: frameId, url: redactedMetadataUrl(capture.url) } : null,
        };
        elements.push(element);
        if (candidate.kept) keptRefs.add(ref);
        hasOverlayControl ||= candidate.kept === "overlay";
        if (!candidate.hiddenInput) pageElementCount += 1;
        targets.set(ref, {
          backendNodeId: candidate.backendNodeId,
          ...(capture.targetId === undefined ? {} : { targetId: capture.targetId }),
          element,
          visibleText: candidate.visibleText,
          ...(pass === "strict" ? {} : { drawnOnly: true as const }),
          ...(collected.value.domOnly ? { domOnly: true as const } : {}),
          ...(candidate.hiddenInput === "secret" ? { hiddenSecretField: true as const } : {}),
          ...(ownFrame ? { ownFrame: true as const } : {}),
        });
      }
      if (collected.value.incomplete) {
        controlsIncomplete = true;
        break;
      }
    }
    if (controlsIncomplete) break;
  }
  const text = textParts.join(" ").replace(/\s+/g, " ").trim();
  return {
    targets,
    elements,
    text: text.slice(0, MAX_SNAPSHOT_TEXT),
    truncated:
      truncated || controlsIncomplete || text.length > MAX_SNAPSHOT_TEXT || pageElementCount >= MAX_SNAPSHOT_ELEMENTS,
    controlsIncomplete,
    overlayCut: overlayMoves && hasOverlayControl && pageElementCount >= MAX_SNAPSHOT_ELEMENTS,
    keep: { refs: keptRefs, note: hasOverlayControl ? SNAPSHOT_OVERLAY_KEPT_NOTE : undefined },
    hasVisualSurface,
    hasFrame,
    hasRoot,
    hasPageContent,
    pageElementCount,
  };
});

const frameDocumentContexts = Effect.fn("Browser.frameDocumentContexts")(function* (
  send: SendCommand,
  sessionId: string | undefined,
  limit: number,
) {
  if (limit <= 0) return [];
  const tree = recordValue((yield* send("Page.getFrameTree", {}, sessionId)).frameTree);
  const frames: string[] = [];
  const pending = (Array.isArray(tree?.childFrames) ? tree.childFrames : []).map((child) => ({
    child: recordValue(child),
    parentOrigin: stringValue(recordValue(tree?.frame)?.securityOrigin),
  }));
  while (pending.length > 0 && frames.length < limit) {
    const next = pending.shift();
    const frame = recordValue(next?.child?.frame);
    const id = stringValue(frame?.id);
    const origin = stringValue(frame?.securityOrigin);
    if (id && origin !== next?.parentOrigin) frames.push(id);
    const children = next?.child?.childFrames;
    if (Array.isArray(children))
      pending.push(...children.map((child) => ({ child: recordValue(child), parentOrigin: origin })));
  }
  const contexts: number[] = [];
  for (const frameId of frames) {
    const contextId = yield* frameAutomationContextId(send, frameId, sessionId).pipe(
      Effect.catch(() => Effect.succeed(undefined)),
    );
    if (contextId !== undefined) contexts.push(contextId);
  }
  return contexts;
});

const collectPageSummaryEffect = Effect.fn("Browser.collectPageSummary")(function* (
  send: SendCommand,
  sessionId: string | undefined,
  maxText: number,
  pass: SnapshotPassKind,
  frameContextId?: number,
) {
  const contextId = frameContextId ?? (yield* automationContextId(send, sessionId));
  const result = yield* send(
    "Runtime.evaluate",
    {
      expression: `(() => {
        const maxNodes = ${MAX_SNAPSHOT_SCANNED_NODES};
        const maxText = ${maxText};
        const roots = ${passRoots(pass)};
        const rootCount = roots.length;
        const seen = new Set();
        const seenTextNodes = new Set();
        const visitedElements = new Set();
        const inView = { parts: [], chars: 0 };
        const outside = { parts: [], chars: 0 };
        let truncated = false;
        ${SCAN_STATE}
        let hasVisualSurface = document.contentType.startsWith('image/');
        let hasFrame = false;
        const range = document.createRange();
        const visibleRects = node => {
          const targetRange = node.ownerDocument === document ? range : node.ownerDocument.createRange();
          targetRange.selectNodeContents(node);
          const rects = [...targetRange.getClientRects()];
          return rects.length > 0 ? rects : null;
        };
        const recordNode = (node, queue, inViewOnly) => {
          if (node.nodeType === Node.TEXT_NODE) {
            if (seenTextNodes.has(node)) return;
            seenTextNodes.add(node);
            if (inView.chars >= maxText) {
              truncated = true;
              return;
            }
            const parentTag = node.parentElement?.localName;
            if (parentTag === 'script' || parentTag === 'style' || parentTag === 'noscript' || parentTag === 'template') return;
            const value = String(node.nodeValue || '').replace(/\\s+/g, ' ').trim();
            if (!value) return;
            const rects = visibleRects(node);
            if (!rects) return;
            const view = node.ownerDocument.defaultView;
            const width = view?.innerWidth ?? 0;
            const height = view?.innerHeight ?? 0;
            const visibleInView = rects.some(rect => rect.bottom > 0 && rect.right > 0 && rect.top < height && rect.left < width);
            if (inViewOnly && !visibleInView) return;
            const target = visibleInView ? inView : outside;
            if (target.chars >= maxText) {
              truncated = true;
              return;
            }
            const part = value.slice(0, maxText - target.chars);
            if (part.length < value.length) truncated = true;
            target.parts.push(part);
            target.chars += part.length + 1;
            return;
          }
          if (node.nodeType !== 1) return;
          if (!inViewOnly) visitedElements.add(node);
          const tag = node.localName;
          if (tag === 'canvas' || tag === 'video') hasVisualSurface = true;
          if (tag === 'iframe' || tag === 'frame') {
            hasFrame = true;
            try { if (node.contentDocument) queue.push(node.contentDocument); } catch {}
          }
          if (node.shadowRoot) queue.push(node.shadowRoot);
        };
        while (roots.length && scanned < maxNodes) {
          const root = roots.shift();
          if (!root || seen.has(root)) continue;
          seen.add(root);
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, ${skipHiddenSubtrees(pass === "strict" ? "strict" : "drawn")});
          let node;
          while ((node = walker.nextNode()) && scanned < maxNodes) {
            scanned++;
            recordNode(node, roots, false);
          }
        }
        if (scanned >= maxNodes) truncated = true;
        if (${pass !== "hidden-overlays"} && scanned >= maxNodes && inView.chars < maxText) {
          ${elementRules(pass === "strict")}
          ${VIEWPORT_HIT_ROOTS_HELPER}
          const viewRoots = viewportHitRoots(visitedElements);
          const viewSeen = new Set();
          scanned = 0;
          veiledRoom = ${VIEWPORT_RECOVERY_NODES};
          veiled.clear();
          while (viewRoots.length && scanned < ${VIEWPORT_RECOVERY_NODES} && inView.chars < maxText) {
            const root = viewRoots.shift();
            if (!root || viewSeen.has(root) || visitedElements.has(root)) continue;
            viewSeen.add(root);
            if (root.nodeType === 1 && (hides(root) || !ancestorsShown(root))) continue;
            if (root.nodeType === 1) recordNode(root, viewRoots, true);
            const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, ${skipHiddenSubtrees(pass === "strict" ? "strict" : "drawn", "viewRoots")});
            let node;
            while ((node = walker.nextNode()) && scanned < ${VIEWPORT_RECOVERY_NODES} && inView.chars < maxText) {
              scanned++;
              recordNode(node, viewRoots, true);
            }
          }
        }
        const text = [...inView.parts, ...outside.parts].join(' ');
        if (text.length > maxText) truncated = true;
        return { text: text.slice(0, maxText), truncated, hasVisualSurface, hasFrame, hasRoot: document.documentElement !== null, roots: rootCount };
      })()`,
      contextId,
      returnByValue: true,
    },
    sessionId,
  );
  const value = recordValue(recordValue(result.result)?.value);
  return {
    text: stringValue(value?.text),
    truncated: value?.truncated === true,
    hasVisualSurface: value?.hasVisualSurface === true,
    hasFrame: value?.hasFrame === true,
    hasRoot: value?.hasRoot !== false,
    roots: numberValue(value?.roots),
  };
});

export const collectFocus = Effect.fn("Browser.collectFocus")(function* (
  send: SendCommand,
  sessionId?: string,
  mainContextId?: number,
) {
  const contextId = mainContextId ?? (yield* automationContextId(send, sessionId));
  const result = yield* send(
    "Runtime.evaluate",
    {
      expression: `(() => {
        let node = document.activeElement;
        let inFrame = false;
        for (let depth = 0; depth < 10 && node; depth += 1) {
          const shadowed = node.shadowRoot?.activeElement;
          if (shadowed) { node = shadowed; continue; }
          let nested = null;
          try { nested = node.contentDocument?.activeElement ?? null; } catch {}
          if (!nested) break;
          inFrame = true;
          node = nested;
        }
        if (!node) return null;
        if (typeof node.checkVisibility === 'function' && !node.checkVisibility({ visibilityProperty: true })) return null;
        const tag = node.localName || '';
        const label = node.getAttribute?.('aria-label') || node.getAttribute?.('placeholder') || node.id || '';
        return {
          tag,
          role: node.getAttribute?.('role') || null,
          name: String(label).slice(0, 500),
          editable: node.isContentEditable === true || ['input', 'textarea', 'select'].includes(tag),
          inFrame,
        };
      })()`,
      contextId,
      returnByValue: true,
    },
    sessionId,
  );
  const value = recordValue(recordValue(result.result)?.value);
  if (!value) return null;
  return {
    tag: stringValue(value.tag),
    role: stringValue(value.role) || null,
    name: stringValue(value.name),
    editable: value.editable === true,
    inFrame: value.inFrame === true,
  };
});

export const pageContainsText = Effect.fn("Browser.pageContainsText")(function* (
  send: SendCommand,
  captures: SnapshotTarget[],
  text: string,
  deadline: number,
) {
  for (const capture of captures) {
    yield* browserSync(() => assertBeforeDeadline(deadline));
    const scanBudgetMs = Math.max(1, deadline - Date.now());
    const contextId = yield* automationContextId(send, capture.sessionId).pipe(
      skipGoneFrame(capture.sessionId, undefined),
    );
    if (contextId === undefined) continue;
    const result = yield* send(
      "Runtime.evaluate",
      {
        expression: `(() => {
          const needle = ${JSON.stringify(text.replace(/\s+/gu, " ").trim())};
          const scanDeadline = performance.now() + ${scanBudgetMs};
          const roots = [document];
          const seen = new Set();
          let combined = '';
          let chars = 0;
          ${SCAN_STATE}
          const isVisibleText = node => {
            const range = node.ownerDocument.createRange();
            range.selectNodeContents(node);
            return range.getClientRects().length > 0;
          };
          while (roots.length && scanned < ${MAX_SNAPSHOT_SCANNED_NODES} && chars < ${MAX_SCANNED_TEXT}) {
            if (performance.now() >= scanDeadline) return { matched: false, expired: true };
            const root = roots.shift();
            if (!root || seen.has(root)) continue;
            seen.add(root);
            const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, ${SKIP_HIDDEN_SUBTREES});
            let node;
            while ((node = walker.nextNode()) && scanned < ${MAX_SNAPSHOT_SCANNED_NODES}) {
              if (performance.now() >= scanDeadline) return { matched: false, expired: true };
              scanned++;
              if (node.nodeType === Node.TEXT_NODE) {
                const parentTag = node.parentElement?.localName;
                if (parentTag === 'script' || parentTag === 'style' || parentTag === 'noscript' || parentTag === 'template') continue;
                if (!isVisibleText(node)) continue;
                const value = String(node.nodeValue || '').replace(/\\s+/g, ' ').trim();
                if (value) {
                  const part = value.slice(0, Math.max(0, ${MAX_SCANNED_TEXT} - chars));
                  combined += (combined ? ' ' : '') + part;
                  chars += part.length + 1;
                  if (combined.includes(needle)) return { matched: true, expired: false };
                }
                continue;
              }
              if (node.nodeType !== 1) continue;
              if ((node.localName === 'iframe' || node.localName === 'frame')) {
                try { if (node.contentDocument) roots.push(node.contentDocument); } catch {}
              }
              if (node.shadowRoot) roots.push(node.shadowRoot);
            }
          }
          return { matched: combined.includes(needle), expired: false };
        })()`,
        contextId,
        returnByValue: true,
      },
      capture.sessionId,
    ).pipe(Effect.catch(() => Effect.succeed(null)));
    yield* browserSync(() => assertBeforeDeadline(deadline));
    const value = recordValue(recordValue(result?.result)?.value);
    if (value?.expired === true) return yield* browserFailure(new Error("Browser wait condition timed out."));
    if (value?.matched === true) return true;
  }
  return false;
});

export const cssObjectMatch = Effect.fn("Browser.cssObjectMatch")(function* (
  send: SendCommand,
  selector: string,
  sessionId: string | undefined,
  limit: number,
) {
  const contextId = yield* automationContextId(send, sessionId);
  const collection = yield* send(
    "Runtime.evaluate",
    {
      expression: `(() => {
        const selector = ${JSON.stringify(selector)};
        const roots = [document];
        const seen = new Set();
        const matches = [];
        let scanned = 0;
        let truncated = false;
        while (roots.length && matches.length < ${limit}) {
          const root = roots.shift();
          if (!root || seen.has(root)) continue;
          seen.add(root);
          for (const node of root.querySelectorAll(selector)) {
            matches.push(node);
            if (matches.length >= ${limit}) break;
          }
          if (truncated || matches.length >= ${limit}) continue;
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
          let node;
          while ((node = walker.nextNode())) {
            if (scanned >= ${MAX_SNAPSHOT_SCANNED_NODES}) {
              truncated = true;
              break;
            }
            scanned++;
            if (node.localName === 'iframe' || node.localName === 'frame') {
              try { if (node.contentDocument) roots.push(node.contentDocument); } catch {}
            }
            if (node.shadowRoot) roots.push(node.shadowRoot);
          }
        }
        if (truncated && matches.length === 0) throw new Error('CSS selector uniqueness scan exceeded the safe node limit.');
        return matches;
      })()`,
      contextId,
      returnByValue: false,
    },
    sessionId,
  );
  const exception = recordValue(collection.exceptionDetails);
  if (exception) return yield* browserFailure(new Error(exceptionDescription(exception)));
  return yield* collectionElements(send, stringValue(recordValue(collection.result)?.objectId), sessionId, limit);
});

export const collectionElements = Effect.fn("Browser.collectionElements")(function* (
  send: SendCommand,
  collectionId: string,
  sessionId: string | undefined,
  limit: number,
) {
  return (yield* readCollection(send, collectionId, sessionId, limit)).elements;
});

const readCollection = Effect.fn("Browser.readCollection")(function* (
  send: SendCommand,
  collectionId: string,
  sessionId: string | undefined,
  limit: number,
) {
  if (!collectionId) return { elements: [], property: () => undefined };
  return yield* Effect.gen(function* () {
    const properties = yield* send("Runtime.getProperties", { objectId: collectionId, ownProperties: true }, sessionId);
    const descriptors = Array.isArray(properties.result) ? properties.result.filter(isDynamicRecord) : [];
    const elements = descriptors
      .filter((descriptor) => /^\d+$/.test(stringValue(descriptor.name)))
      .sort((left, right) => Number(left.name) - Number(right.name))
      .map((descriptor) => stringValue(recordValue(descriptor.value)?.objectId))
      .filter(Boolean)
      .slice(0, limit);
    const property = (name: string) =>
      recordValue(descriptors.find((descriptor) => descriptor.name === name)?.value)?.value;
    return { elements, property };
  }).pipe(Effect.ensuring(send("Runtime.releaseObject", { objectId: collectionId }, sessionId).pipe(Effect.ignore)));
});

export const semanticAxMatches = Effect.fn("Browser.semanticAxMatches")(function* (
  send: SendCommand,
  capture: SnapshotTarget,
  target: Extract<BrowserTarget, { kind: "role" | "text" }>,
  allowNonActionableRole: boolean,
  deadline: number | undefined,
  limit: number,
) {
  yield* browserSync(() => assertBeforeDeadline(deadline));
  yield* send("Accessibility.enable", {}, capture.sessionId);
  const matches: SemanticMatch[] = [];
  const seen = new Set<number>();
  const frameTree = yield* send("Page.getFrameTree", {}, capture.sessionId);
  const ids = frameIds(frameTree);
  for (const frameId of ids) {
    const tree = yield* send("Accessibility.getFullAXTree", { frameId }, capture.sessionId).pipe(
      Effect.catchIf(
        (failure) => frameId !== ids[0] && isFrameGone(failure),
        () => Effect.succeed({ nodes: [] }),
      ),
    );
    yield* browserSync(() => assertBeforeDeadline(deadline));
    for (const node of Array.isArray(tree.nodes) ? tree.nodes.filter(isDynamicRecord) : []) {
      if (node.ignored === true) continue;
      const backendNodeId = numberValue(node.backendDOMNodeId);
      const role = axValue(node.role).toLowerCase();
      if (!backendNodeId || seen.has(backendNodeId)) continue;
      seen.add(backendNodeId);
      const name = axValue(node.name).slice(0, 500);
      const description = axValue(node.description).slice(0, 500);
      const matched =
        target.kind === "role"
          ? (allowNonActionableRole || ACTIONABLE_ROLES.has(role)) &&
            role === target.role.toLowerCase() &&
            (!target.name || textMatches(name, target.name, target.exact))
          : ACTIONABLE_ROLES.has(role) &&
            [name, description].some((value) => textMatches(value, target.text, target.exact));
      if (!matched) continue;
      matches.push({
        backendNodeId,
        ...(capture.sessionId === undefined ? {} : { sessionId: capture.sessionId }),
        ...(capture.targetId === undefined ? {} : { targetId: capture.targetId }),
        role,
        name,
      });
      if (matches.length >= limit) return matches;
    }
  }
  return matches;
});

export const visibleTextObjectMatches = Effect.fn("Browser.visibleTextObjectMatches")(function* (
  send: SendCommand,
  capture: SnapshotTarget,
  target: Extract<BrowserTarget, { kind: "text" }>,
  deadline: number | undefined,
  limit: number,
  plainText: boolean,
) {
  yield* browserSync(() => assertBeforeDeadline(deadline));
  const contextId = yield* automationContextId(send, capture.sessionId);
  const collectLimit = plainText ? MAX_SNAPSHOT_CANDIDATES : limit;
  const collection = yield* send(
    "Runtime.evaluate",
    {
      expression: `(() => {
        const roles = new Set(${JSON.stringify([...ACTIONABLE_ROLES])});
        const needle = ${JSON.stringify(target.text.trim().toLocaleLowerCase())};
        const exact = ${target.exact === true};
        const plainText = ${plainText};
        const roots = [document];
        const seenRoots = new Set();
        const matches = [];
        ${SCAN_STATE}
        let truncated = false;
        const isCandidate = node => {
          if (node.nodeType !== 1) return false;
          const explicitRole = (node.getAttribute('role') || '').trim().split(/\\s+/)[0].toLowerCase();
          const tag = node.localName;
          const semantic = tag === 'button' || tag === 'summary' || (tag === 'a' && node.hasAttribute('href')) ||
            tag === 'select' || tag === 'textarea' || (tag === 'input' && node.type !== 'hidden') || node.isContentEditable;
          if (!semantic && !roles.has(explicitRole)) return false;
          return node.getClientRects().length > 0;
        };
        const ownText = node => [...node.childNodes]
          .filter(child => child.nodeType === 3)
          .map(child => child.nodeValue)
          .join('')
          .replace(/\\s+/g, ' ')
          .trim()
          .toLocaleLowerCase();
        const matchesNeedle = node => {
          if (plainText) return node.nodeType === 1 && ownText(node) === needle && node.getClientRects().length > 0;
          if (!isCandidate(node)) return false;
          const value = String(node.innerText ?? node.textContent ?? '').replace(/\\s+/g, ' ').trim().toLocaleLowerCase();
          return exact ? value === needle : value.includes(needle);
        };
        const isOnTop = node => {
          const rect = [...node.getClientRects()].find(box => box.width > 0 && box.height > 0);
          if (!rect) return false;
          const root = node.getRootNode();
          const surface = typeof root.elementFromPoint === 'function' ? root : node.ownerDocument;
          const hit = surface.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
          return !!hit && (hit === node || node.contains(hit));
        };
        const hasPointer = node => node.ownerDocument.defaultView?.getComputedStyle(node).cursor === 'pointer';
        const prefer = (list, test) => {
          const kept = list.filter(test);
          return kept.length ? kept : list;
        };
        while (roots.length && matches.length < ${collectLimit}) {
          if (scanned >= ${MAX_SNAPSHOT_SCANNED_NODES}) {
            truncated = true;
            break;
          }
          const root = roots.shift();
          if (!root || seenRoots.has(root)) continue;
          seenRoots.add(root);
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, ${SKIP_HIDDEN_SUBTREES});
          while (matches.length < ${collectLimit}) {
            const node = walker.nextNode();
            if (!node) break;
            if (scanned >= ${MAX_SNAPSHOT_SCANNED_NODES}) {
              truncated = true;
              break;
            }
            scanned++;
            if (node.shadowRoot) roots.push(node.shadowRoot);
            if (node.localName === 'iframe' || node.localName === 'frame') {
              try { if (node.contentDocument) roots.push(node.contentDocument); } catch {}
            }
            if (matchesNeedle(node)) matches.push(node);
          }
          if (truncated) break;
        }
        if (truncated && matches.length < 2) throw new Error('Semantic target uniqueness scan exceeded the safe node limit.');
        if (!plainText) return matches;
        const ranked = matches.length < ${collectLimit} ? prefer(prefer(matches, hasPointer), isOnTop) : matches;
        return ranked.slice(0, ${limit});
      })()`,
      contextId,
      returnByValue: false,
    },
    capture.sessionId,
  );
  const exception = recordValue(collection.exceptionDetails);
  if (exception) return yield* browserFailure(new Error(exceptionDescription(exception)));
  return yield* collectionElements(
    send,
    stringValue(recordValue(collection.result)?.objectId),
    capture.sessionId,
    limit,
  );
});

export interface TargetCandidateText {
  tag: string;
  text: string;
  item: string;
}

export const describeTargetCandidates = Effect.fn("Browser.describeTargetCandidates")(function* (
  send: SendCommand,
  sessionId: string | undefined,
  backendNodeIds: number[],
) {
  const executionContextId = yield* automationContextId(send, sessionId);
  const objectIds: string[] = [];
  return yield* Effect.gen(function* () {
    for (const backendNodeId of backendNodeIds) {
      const resolved = yield* send("DOM.resolveNode", { backendNodeId, executionContextId }, sessionId).pipe(
        Effect.catch(() => Effect.succeed<CdpResult>({})),
      );
      objectIds.push(stringValue(recordValue(resolved.object)?.objectId));
    }
    const resolvedIds = objectIds.filter(Boolean);
    const [first] = resolvedIds;
    if (!first) return [];
    const result = yield* send(
      "Runtime.callFunctionOn",
      {
        objectId: first,
        functionDeclaration: String.raw`function(...nodes) {
          const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
          const rendered = (element) =>
            element.checkVisibility ? element.checkVisibility() : element.getClientRects().length > 0;
          return nodes.map((node) => {
            if (!rendered(node)) return { tag: node.localName, text: '', item: '' };
            const text = clean(node.innerText);
            const own = clean(node.textContent);
            const twins = new Map();
            const isTwin = (peer) => {
              let known = twins.get(peer);
              if (known === undefined) {
                known = peer !== node && peer.childElementCount === node.childElementCount && clean(peer.textContent) === own;
                twins.set(peer, known);
              }
              return known;
            };
            const holdsTwin = (parent) => {
              const peers = parent.getElementsByTagName(node.localName);
              for (let index = 0; index < peers.length && index < ${MAX_CANDIDATE_PEERS}; index++) {
                if (isTwin(peers[index])) return true;
              }
              return false;
            };
            let item = '';
            for (let parent = node.parentElement, depth = 0; parent && depth < 8; parent = parent.parentElement, depth++) {
              if (nodes.some((other) => other !== node && parent.contains(other)) || holdsTwin(parent)) break;
              const parentText = clean(parent.innerText);
              if (parentText.length > ${MAX_CANDIDATE_ITEM_TEXT}) {
                if (!item) item = parentText;
                break;
              }
              if (parentText.length > text.length) item = parentText;
            }
            return { tag: node.localName, text: text.slice(0, ${MAX_CANDIDATE_TEXT}), item: item.slice(0, ${MAX_CANDIDATE_ITEM_TEXT}) };
          });
        }`,
        arguments: resolvedIds.map((objectId) => ({ objectId })),
        returnByValue: true,
      },
      sessionId,
    );
    const values = recordValue(result.result)?.value;
    const described = (Array.isArray(values) ? values.filter(isDynamicRecord) : []).map(
      (value): TargetCandidateText => ({
        tag: stringValue(value.tag),
        text: stringValue(value.text),
        item: stringValue(value.item),
      }),
    );
    let next = 0;
    return objectIds.map((objectId) => (objectId ? described[next++] : undefined));
  }).pipe(
    Effect.ensuring(
      Effect.gen(function* () {
        yield* Effect.all(
          objectIds
            .filter(Boolean)
            .map((objectId) => Effect.exit(send("Runtime.releaseObject", { objectId }, sessionId))),
          { concurrency: "unbounded" },
        );
      }).pipe(Effect.orDie),
    ),
  );
});

const collectActionableNodesEffect = Effect.fn("Browser.collectActionableNodes")(function* (
  send: SendCommand,
  capture: SnapshotTarget,
  limit: number,
  pass: SnapshotPassKind,
  deadline?: number,
  frameContextId?: number,
  listSecretFields = false,
  controlDeadline?: number,
) {
  const drawnOnly = pass !== "strict";
  yield* browserSync(() => assertBeforeDeadline(deadline));
  const emptyIncomplete = { nodes: [], overlayMoves: false, domOnly: false, incomplete: true };
  if (controlDeadline !== undefined && Date.now() >= controlDeadline) return emptyIncomplete;
  const domEnabled = yield* withinControlBudget(send("DOM.enable", {}, capture.sessionId), controlDeadline);
  if (Option.isNone(domEnabled)) return emptyIncomplete;
  yield* browserSync(() => assertBeforeDeadline(deadline));
  const resolvedContext =
    frameContextId !== undefined
      ? Option.some(frameContextId)
      : yield* withinControlBudget(automationContextId(send, capture.sessionId), controlDeadline);
  if (Option.isNone(resolvedContext)) return emptyIncomplete;
  const contextId = resolvedContext.value;
  const results: Array<{
    backendNodeId: number;
    node: CdpResult;
    ax: CdpResult;
    role: string;
    name: string;
    visibleText: string;
    rangeValue: string | null;
    hiddenInput: HiddenInputUse | null;
    kept: "overlay" | "focus" | null;
    domDescription?: string;
    domValue?: string | null;
    domStates?: string[];
  }> = [];
  let pageElementCount = 0;
  let incomplete = false;
  const evaluatedCollection = yield* withinControlBudget(
    send(
      "Runtime.evaluate",
      {
        expression: actionableNodesExpression(
          MAX_SNAPSHOT_CANDIDATES,
          drawnOnly ? "drawn-usable" : "strict",
          pass,
          listSecretFields && !drawnOnly,
          limit,
        ),
        contextId,
        returnByValue: false,
      },
      capture.sessionId,
    ),
    controlDeadline,
  );
  if (Option.isNone(evaluatedCollection)) return emptyIncomplete;
  const collection = evaluatedCollection.value;
  const exception = recordValue(collection.exceptionDetails);
  if (exception) return yield* browserFailure(new Error(exceptionDescription(exception)));
  const collectionObjectId = stringValue(recordValue(collection.result)?.objectId);
  const readResult = yield* withinControlBudget(
    readCollection(send, collectionObjectId, capture.sessionId, MAX_SNAPSHOT_CANDIDATES),
    controlDeadline,
  );
  if (Option.isNone(readResult)) {
    if (collectionObjectId) {
      yield* send("Runtime.releaseObject", { objectId: collectionObjectId }, capture.sessionId).pipe(Effect.ignore);
    }
    return emptyIncomplete;
  }
  const collected = readResult.value;
  const objectIds = collected.elements;
  const oversizedDom = collected.property("oversizedDom") === true;
  const listedIndexes = (name: string) =>
    new Set(stringValue(collected.property(name)).split(",").filter(Boolean).map(Number));
  const overlayIndexes = listedIndexes("overlayIndexes");
  const focusedIndexes = listedIndexes("focusedIndexes");
  yield* Effect.gen(function* () {
    if (objectIds.length === 0) return;
    if (oversizedDom) {
      const [firstObjectId] = objectIds;
      if (!firstObjectId) return;
      const metaResult = yield* withinControlBudget(
        send(
          "Runtime.callFunctionOn",
          {
            objectId: firstObjectId,
            functionDeclaration: `function(...nodes) {
              ${domControlMetadataHelpers(!drawnOnly)}
              return nodes.map((node) => {
                if (!node || node.nodeType !== 1) return null;
                const hiddenInput = hiddenInputUse(node);
                const role = domRoleOf(node);
                const visibleText = domVisibleTextOf(node, hiddenInput);
                const name = domNameOf(node, role, visibleText, hiddenInput);
                return {
                  role,
                  name,
                  description: domDescriptionOf(node),
                  value: domValueOf(node),
                  states: domStatesOf(node),
                  visibleText,
                  hiddenInput,
                };
              });
            }`,
            arguments: objectIds.map((objectId) => ({ objectId })),
            returnByValue: true,
          },
          capture.sessionId,
        ),
        controlDeadline,
      );
      if (Option.isNone(metaResult)) {
        incomplete = true;
        return;
      }
      const metaException = recordValue(metaResult.value.exceptionDetails);
      if (metaException) return yield* browserFailure(new Error(exceptionDescription(metaException)));
      const rawValues = recordValue(metaResult.value.result)?.value;
      const entries = Array.isArray(rawValues) ? rawValues : [];
      const actionable: Array<{
        position: number;
        objectId: string;
        role: string;
        name: string;
        description: string;
        value: string | null;
        states: string[];
        visibleText: string;
        hiddenInput: HiddenInputUse | null;
      }> = [];
      let plannedPageCount = 0;
      for (let index = 0; index < objectIds.length; index += 1) {
        const objectId = objectIds[index];
        const meta = recordValue(entries[index]);
        if (!objectId || !meta) continue;
        const role = stringValue(meta.role);
        if (!ACTIONABLE_ROLES.has(role)) continue;
        const hiddenInput = hiddenInputUse(meta.hiddenInput);
        if (!hiddenInput && plannedPageCount >= limit) continue;
        const states = Array.isArray(meta.states) ? meta.states.filter(isString) : [];
        actionable.push({
          position: index,
          objectId,
          role,
          name: stringValue(meta.name).slice(0, 500),
          description: stringValue(meta.description).slice(0, 500),
          value: isString(meta.value) ? meta.value : null,
          states,
          visibleText: stringValue(meta.visibleText),
          hiddenInput,
        });
        if (!hiddenInput) plannedPageCount += 1;
      }
      for (let offset = 0; offset < actionable.length; offset += RESOLUTION_CHUNK_SIZE) {
        if (controlDeadline !== undefined && Date.now() >= controlDeadline) {
          incomplete = true;
          break;
        }
        const chunk = actionable.slice(offset, offset + RESOLUTION_CHUNK_SIZE);
        const described = yield* withinControlBudget(
          Effect.all(
            chunk.map((item) =>
              send("DOM.describeNode", { objectId: item.objectId, depth: 0 }, capture.sessionId).pipe(
                Effect.catch(() => Effect.succeed<CdpResult>({})),
              ),
            ),
            { concurrency: "unbounded" },
          ),
          controlDeadline,
        );
        if (Option.isNone(described)) {
          incomplete = true;
          break;
        }
        for (const [index, description] of described.value.entries()) {
          const item = chunk[index];
          if (!item || (!item.hiddenInput && pageElementCount >= limit)) continue;
          const node = recordValue(description.node);
          const backendNodeId = numberValue(node?.backendNodeId);
          if (!node || !backendNodeId) continue;
          const kept = overlayIndexes.has(item.position)
            ? "overlay"
            : focusedIndexes.has(item.position)
              ? "focus"
              : null;
          results.push({
            backendNodeId,
            node,
            ax: {},
            role: item.role,
            name: item.name,
            visibleText: item.visibleText,
            rangeValue: null,
            hiddenInput: item.hiddenInput,
            kept,
            domDescription: item.description,
            domValue: item.value,
            domStates: item.states,
          });
          if (!item.hiddenInput) pageElementCount += 1;
        }
        yield* browserSync(() => assertBeforeDeadline(deadline));
      }
      return;
    }
    const axEnabled = yield* withinControlBudget(send("Accessibility.enable", {}, capture.sessionId), controlDeadline);
    if (Option.isNone(axEnabled)) {
      incomplete = true;
      return;
    }
    for (let offset = 0; offset < objectIds.length && pageElementCount < limit; offset += RESOLUTION_CHUNK_SIZE) {
      if (controlDeadline !== undefined && Date.now() >= controlDeadline) {
        incomplete = true;
        break;
      }
      const batch = objectIds.slice(offset, offset + RESOLUTION_CHUNK_SIZE);
      const resolved = yield* withinControlBudget(
        Effect.all(
          batch.map((objectId) =>
            Effect.gen(function* () {
              const [description, partialAxTree, pageReadResult] = yield* Effect.all(
                [
                  send("DOM.describeNode", { objectId, depth: 0 }, capture.sessionId),
                  send("Accessibility.getPartialAXTree", { objectId, fetchRelatives: false }, capture.sessionId),
                  send(
                    "Runtime.callFunctionOn",
                    {
                      objectId,
                      functionDeclaration: `function() {
                        ${elementRules(!drawnOnly)}
                        const text = ${ELEMENT_TEXT_EXPRESSION};
                        const rangeInput = this.localName === 'input' && (this.type === 'number' || this.type === 'range');
                        return { text, rangeValue: rangeInput ? String(this.value) : null, hiddenInput: hiddenInputUse(this) };
                      }`,
                      returnByValue: true,
                    },
                    capture.sessionId,
                  ),
                ],
                { concurrency: "unbounded" },
              );
              const node = recordValue(description.node);
              const backendNodeId = numberValue(node?.backendNodeId);
              if (!node || !backendNodeId) return null;
              const axNodes = Array.isArray(partialAxTree.nodes) ? partialAxTree.nodes.filter(isDynamicRecord) : [];
              const ax =
                axNodes.find((candidate) => numberValue(candidate.backendDOMNodeId) === backendNodeId) ?? axNodes[0];
              const pageRead = recordValue(recordValue(pageReadResult.result)?.value);
              const hiddenInput = hiddenInputUse(pageRead?.hiddenInput);
              if (!drawnOnly && (!ax || ax.ignored === true) && !hiddenInput) return null;
              const visibleText = stringValue(pageRead?.text);
              const rangeValue = isString(pageRead?.rangeValue) ? pageRead.rangeValue : null;
              const { role, name } = controlIdentity(node, ax, visibleText);
              if (!ACTIONABLE_ROLES.has(role)) return null;
              return { backendNodeId, node, ax: ax ?? {}, role, name, visibleText, rangeValue, hiddenInput };
            }),
          ),
          { concurrency: "unbounded" },
        ),
        controlDeadline,
      );
      if (Option.isNone(resolved)) {
        incomplete = true;
        break;
      }
      for (const [index, candidate] of resolved.value.entries()) {
        if (candidate === null || (!candidate.hiddenInput && pageElementCount >= limit)) continue;
        const position = offset + index;
        const kept = overlayIndexes.has(position) ? "overlay" : focusedIndexes.has(position) ? "focus" : null;
        results.push({ ...candidate, kept });
        if (!candidate.hiddenInput) pageElementCount += 1;
      }
      yield* browserSync(() => assertBeforeDeadline(deadline));
    }
  }).pipe(
    Effect.ensuring(
      Effect.gen(function* () {
        yield* Effect.all(
          objectIds.map((objectId) => Effect.exit(send("Runtime.releaseObject", { objectId }, capture.sessionId))),
          { concurrency: "unbounded" },
        );
      }).pipe(Effect.orDie),
    ),
  );
  return {
    nodes: results,
    overlayMoves: collected.property("overlayMoves") === true,
    domOnly: oversizedDom,
    incomplete,
  };
});

function actionableNodesExpression(
  limit: number,
  rule: HiddenSubtreeRule,
  pass: SnapshotPassKind,
  listSecretFields: boolean,
  capacity: number,
): string {
  return `(() => {
    const roles = new Set(${JSON.stringify([...ACTIONABLE_ROLES])});
    const oversizedDom = ${OVERSIZED_DOM_PROBE};
    const roots = ${passRoots(pass)};
    const seenRoots = new Set();
    const visitedElements = new Set();
    const inView = [];
    const inViewSet = new Set();
    const outside = [];
    const hiddenFileInputs = [];
    const hiddenFileSet = new Set();
    const hiddenSecretFields = [];
    const hiddenSecretSet = new Set();
    ${SCAN_STATE}
    const isInView = node => {
      const view = node.ownerDocument.defaultView;
      const width = view?.innerWidth ?? 0;
      const height = view?.innerHeight ?? 0;
      return [...node.getClientRects()].some(rect => rect.bottom > 0 && rect.right > 0 && rect.top < height && rect.left < width);
    };
    const isCandidate = node => {
      if (node.nodeType !== 1) return false;
      const explicitRole = (node.getAttribute('role') || '').trim().split(/\\s+/)[0].toLowerCase();
      const tag = node.localName;
      const semantic = tag === 'button' || tag === 'summary' || (tag === 'a' && node.hasAttribute('href')) ||
        tag === 'select' || tag === 'textarea' || (tag === 'input' && node.type !== 'hidden') || node.isContentEditable;
      if (!semantic && !roles.has(explicitRole)) return false;
      return node.getClientRects().length > 0;
    };
    ${elementRules(rule === "strict")}
    const onHiddenElement = node => {
      if (!oversizedDom) return;
      if (
        hiddenFileInputs.length < ${MAX_HIDDEN_FILE_INPUTS} &&
        node.localName === 'input' &&
        node.type === 'file' &&
        !hiddenFileSet.has(node) &&
        !node.disabled &&
        hides(node) &&
        ancestorsShown(node) &&
        !parentVeiled(node) &&
        !outsideModal(node)
      ) {
        hiddenFileSet.add(node);
        hiddenFileInputs.push(node);
      }
      if (${listSecretFields} && hiddenSecretFields.length < ${MAX_HIDDEN_SECRET_FIELDS}) {
        if (node.localName === 'input' && !hiddenSecretSet.has(node) && concealedSecretField(node)) {
          hiddenSecretSet.add(node);
          hiddenSecretFields.push(node);
        } else if (node.childElementCount <= 5 && concealed(node) && !unusable(node)) {
          const innerInput = node.querySelector('input:not([type="hidden"])');
          if (innerInput && !hiddenSecretSet.has(innerInput) && concealedSecretField(innerInput)) {
            hiddenSecretSet.add(innerInput);
            hiddenSecretFields.push(innerInput);
          }
        }
      }
    };
    const isShown = node => node.getClientRects().length > 0 && !hides(node) && ancestorsShown(node);
    const limit = ${Math.max(0, limit)};
    const visit = (node, queue, add, recordVisited = false) => {
      if (recordVisited && node.nodeType === 1) visitedElements.add(node);
      if (node.shadowRoot) queue.push(node.shadowRoot);
      if (node.localName === 'iframe' || node.localName === 'frame') {
        try { if (node.contentDocument) queue.push(node.contentDocument); } catch {}
      }
      if (isCandidate(node)) add(node);
    };
    const walk = (queue, seen, isFull, add, maxBudget = ${MAX_SNAPSHOT_SCANNED_NODES}, recordVisited = false) => {
      while (queue.length && scanned < maxBudget && !isFull()) {
        const root = queue.shift();
        if (!root || seen.has(root)) continue;
        seen.add(root);
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, ${skipHiddenSubtrees(rule, "queue", "onHiddenElement")});
        let node;
        while ((node = walker.nextNode()) && scanned < maxBudget && !isFull()) {
          scanned++;
          visit(node, queue, add, recordVisited);
        }
      }
    };
    const listsPage = ${pass !== "hidden-overlays"};
    let focused = listsPage ? document.activeElement : null;
    while (focused?.shadowRoot?.activeElement) focused = focused.shadowRoot.activeElement;
    const overlay = new Set();
    const overlayOutside = new Set();
    const addOverlayControl = node => (isInView(node) ? overlay : overlayOutside).add(node);
    const seenInOverlays = new Set();
    for (const root of listsPage ? (${openOverlayRootsFunction()})(focused, isShown, parentOf, oversizedDom) : []) {
      const queue = [root];
      visit(root, queue, addOverlayControl);
      walk(queue, seenInOverlays, () => overlay.size >= limit, addOverlayControl);
    }
    const focusedControl = focused && focused !== document.body && isCandidate(focused) && isInView(focused) && isShown(focused)
      ? [focused]
      : [];
    scanned = 0;
    veiledRoom = ${MAX_SNAPSHOT_SCANNED_NODES};
    walk(roots, seenRoots, () => inView.length >= limit, node => {
      if (isInView(node)) {
        if (!inViewSet.has(node)) {
          inViewSet.add(node);
          inView.push(node);
        }
      } else if (outside.length < limit) outside.push(node);
    }, ${MAX_SNAPSHOT_SCANNED_NODES}, true);
    if (listsPage && scanned >= ${MAX_SNAPSHOT_SCANNED_NODES} && inView.length < limit) {
      ${VIEWPORT_HIT_ROOTS_HELPER}
      const viewRoots = viewportHitRoots(visitedElements);
      const viewSeen = new Set();
      scanned = 0;
      veiledRoom = ${VIEWPORT_RECOVERY_NODES};
      veiled.clear();
      const addInViewOnly = node => {
        if (isInView(node) && !inViewSet.has(node)) {
          inViewSet.add(node);
          inView.push(node);
        }
      };
      for (const root of viewRoots) {
        if (scanned >= ${VIEWPORT_RECOVERY_NODES} || inView.length >= limit) break;
        if (visitedElements.has(root)) continue;
        if (root.nodeType === 1 && (hides(root) || !ancestorsShown(root))) continue;
        const queue = [root];
        if (root.nodeType === 1) visit(root, queue, addInViewOnly);
        walk(queue, viewSeen, () => inView.length >= limit, addInViewOnly, ${VIEWPORT_RECOVERY_NODES});
      }
    }
    const fieldRoots = new Set([...[...seenInOverlays].filter(root => root.nodeType !== 1), ...seenRoots]);
    if (oversizedDom) {
      for (const root of fieldRoots) {
        const needsFiles = hiddenFileInputs.length < ${MAX_HIDDEN_FILE_INPUTS};
        const needsSecrets = ${listSecretFields} && hiddenSecretFields.length < ${MAX_HIDDEN_SECRET_FIELDS};
        if (!needsFiles && !needsSecrets) break;
        const inputs = typeof root.getElementsByTagName === 'function' ? root.getElementsByTagName('input') : root.querySelectorAll('input');
        for (const input of inputs) {
          const type = input.type;
          if (type === 'file') {
            if (
              hiddenFileInputs.length < ${MAX_HIDDEN_FILE_INPUTS} &&
              !hiddenFileSet.has(input) &&
              !input.disabled &&
              hides(input) &&
              ancestorsShown(input) &&
              !parentVeiled(input) &&
              !outsideModal(input)
            ) {
              hiddenFileSet.add(input);
              hiddenFileInputs.push(input);
            }
          } else if (
            ${listSecretFields} &&
            hiddenSecretFields.length < ${MAX_HIDDEN_SECRET_FIELDS} &&
            ['password', 'text', 'tel', 'number'].includes(type) &&
            !hiddenSecretSet.has(input) &&
            concealedSecretField(input)
          ) {
            hiddenSecretSet.add(input);
            hiddenSecretFields.push(input);
          }
          if (
            hiddenFileInputs.length >= ${MAX_HIDDEN_FILE_INPUTS} &&
            (!${listSecretFields} || hiddenSecretFields.length >= ${MAX_HIDDEN_SECRET_FIELDS})
          ) {
            break;
          }
        }
      }
    } else {
      for (const root of fieldRoots) {
        for (const input of root.querySelectorAll('input[type=file]')) {
          if (hiddenFileInputs.length >= ${MAX_HIDDEN_FILE_INPUTS}) break;
          if (input.disabled || !hides(input) || !ancestorsShown(input) || parentVeiled(input) || outsideModal(input)) continue;
          hiddenFileInputs.push(input);
        }
      }
      for (const root of ${listSecretFields} ? fieldRoots : []) {
        for (const input of root.querySelectorAll('input')) {
          if (hiddenSecretFields.length >= ${MAX_HIDDEN_SECRET_FIELDS}) break;
          if (concealedSecretField(input)) hiddenSecretFields.push(input);
        }
      }
    }
    const inOrder = (...groups) => [...new Set([...hiddenSecretFields, ...groups.flat()])];
    const cuts = (order, nodes) => {
      const kept = new Set(order.slice(0, ${Math.max(0, capacity)}));
      return nodes.some(node => !kept.has(node));
    };
    let order = inOrder(inView, hiddenFileInputs, outside);
    const overlayControls = new Set([...overlay, ...overlayOutside]);
    const overlayMoves = cuts(order, [...overlayControls]);
    if (overlayMoves) order = inOrder([...overlay], inView, hiddenFileInputs, [...overlayOutside], outside);
    if (cuts(order, focusedControl)) order = inOrder(focusedControl, order);
    const listedNodes = order.slice(0, limit);
    const indexesOf = nodes => listedNodes.flatMap((node, index) => nodes.has(node) ? [index] : []).join();
    const overlayIndexes = indexesOf(overlayControls);
    const focusedIndexes = indexesOf(new Set(focusedControl));
    Object.assign(listedNodes, { overlayMoves, overlayIndexes, focusedIndexes, oversizedDom });
    return listedNodes;
  })()`;
}

function openOverlayRootsFunction(): string {
  return `((focused, isShown, parentOf, oversizedDom) => {
    const popupRoles = ['menu', 'listbox', 'dialog', 'alertdialog', 'tree', 'grid'];
    const focusRoles = ['menu', 'dialog', 'alertdialog'];
    const roleOf = node => (node.getAttribute('role') || '').trim().split(/\\s+/)[0].toLowerCase();
    const isPopup = (node, roles) => roles.includes(roleOf(node)) || (node.localName === 'dialog' && node.open) ||
      node.getAttribute('aria-modal') === 'true' || node.hasAttribute('popover');
    const opensPopup = control => roleOf(control) === 'combobox' ||
      !['', 'false'].includes((control.getAttribute('aria-haspopup') || '').trim().toLowerCase());
    const found = [];
    const addControlledPopups = control => {
      if (!control || control.getAttribute?.('aria-expanded') !== 'true' || !opensPopup(control)) return;
      const ids = ((control.getAttribute('aria-controls') || '') + ' ' + (control.getAttribute('aria-owns') || '')).trim().split(/\\s+/);
      for (const id of ids) {
        const target = id ? control.getRootNode().getElementById?.(id) : null;
        if (target && isPopup(target, popupRoles)) found.push(target);
      }
    };
    for (let node = focused; node && node !== document.body; node = parentOf(node)) {
      if (isPopup(node, focusRoles)) { found.push(node); break; }
      addControlledPopups(node);
    }
    if (oversizedDom) {
      ${VIEWPORT_PROBE_HELPERS}
      const checkOpen = node => {
        if (!node || node.nodeType !== 1) return false;
        if (node.localName === 'dialog' && node.open) return true;
        if (node.getAttribute('aria-modal') === 'true') return true;
        try { if (node.matches(':popover-open')) return true; } catch {}
        return false;
      };
      const inspectAncestors = start => {
        for (let node = start; node && node !== document.body && node !== document.documentElement; node = parentOf(node)) {
          if (checkOpen(node)) found.push(node);
          addControlledPopups(node);
        }
      };
      for (const child of bodyEdgeChildren(50)) {
        if (checkOpen(child)) found.push(child);
      }
      const points = [[0.5, 0.5], [0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]];
      for (const hit of viewportPointHits(points)) inspectAncestors(hit);
    } else {
      for (const control of document.querySelectorAll('[aria-expanded="true"][aria-controls], [aria-expanded="true"][aria-owns]')) {
        addControlledPopups(control);
      }
      let opened = [];
      try { opened = [...document.querySelectorAll('dialog[open], [aria-modal="true"], :popover-open')]; } catch {
        opened = [...document.querySelectorAll('dialog[open], [aria-modal="true"]')];
      }
      found.push(...opened);
    }
    const shown = [...new Set(found)].filter(isShown);
    const nesting = node => shown.filter(other => other.contains(node)).length;
    return shown.sort((left, right) => nesting(right) - nesting(left));
  })`;
}

function redactedMetadataUrl(value: string | undefined): string {
  if (!value) return "";
  try {
    const url = new URL(value);
    url.username = "";
    url.password = "";
    url.search = "";
    url.hash = "";
    return url.toString().slice(0, INPUT_LIMITS.browserUrl);
  } catch {
    return "";
  }
}

interface SnapshotKeep {
  refs: ReadonlySet<string>;
  note: string | undefined;
}

const KEEP_NOTHING: SnapshotKeep = { refs: new Set(), note: undefined };

export function boundSerializedSnapshot(snapshot: BrowserSnapshot, keep = KEEP_NOTHING): void {
  let bytes = Buffer.byteLength(JSON.stringify(snapshot));
  while (bytes > MAX_SERIALIZED_SNAPSHOT_BYTES) {
    if (snapshot.text.length > 0) {
      snapshot.truncated = true;
      const excess = bytes - MAX_SERIALIZED_SNAPSHOT_BYTES;
      snapshot.text = snapshot.text.slice(0, Math.max(0, snapshot.text.length - Math.max(1, excess)));
    } else if (snapshot.elements.length > 0) {
      snapshot.elements.splice(
        snapshot.elements.findLastIndex((element) => !keep.refs.has(element.ref)),
        1,
      );
      snapshot.truncated = true;
      if (keep.note) snapshot.elementsNote ??= keep.note;
    } else if (snapshot.diagnostics.length > 0) snapshot.diagnostics.shift();
    else if (snapshot.actions.length > 0) snapshot.actions.shift();
    else throw new Error("Browser snapshot exceeds its serialized size limit.");
    bytes = Buffer.byteLength(JSON.stringify(snapshot));
  }
}

export function fallbackRole(node: CdpResult): string {
  const tag = (stringValue(node.localName) || stringValue(node.nodeName)).toLowerCase();
  const attributes = nodeAttributes(node.attributes);
  const role = (attributes.role ?? "").trim().split(/\s+/u)[0]?.toLowerCase() ?? "";
  if (role && role !== "none" && role !== "presentation") return role;
  if (tag === "button" || tag === "summary") return "button";
  if (tag === "a") return "link";
  if (tag === "select") return attributes.multiple === undefined ? "combobox" : "listbox";
  if (tag === "textarea" || attributes.contenteditable !== undefined) return "textbox";
  if (tag !== "input") return "";
  if (attributes.type === "checkbox") return "checkbox";
  if (attributes.type === "radio") return "radio";
  if (attributes.type === "range") return "slider";
  if (attributes.type === "number") return "spinbutton";
  if (["button", "submit", "reset", "image", "file"].includes(attributes.type ?? "")) return "button";
  return "textbox";
}

export function controlIdentity(
  node: CdpResult,
  ax: CdpResult | undefined,
  visibleText: string,
): { role: string; name: string } {
  if (ax && ax.ignored !== true) {
    return { role: axValue(ax.role).toLowerCase() || fallbackRole(node), name: axValue(ax.name).slice(0, 500) };
  }
  const attributes = nodeAttributes(node.attributes);
  const role = fallbackRole(node);
  const value = stringValue(node.localName) === "input" && role === "button" ? attributes.value || attributes.alt : "";
  const name = attributes["aria-label"] || visibleText || value || attributes.placeholder || attributes.title || "";
  return { role, name: name.slice(0, 500) };
}

function nodeAttributes(value: unknown): Record<string, string> {
  const raw = Array.isArray(value) ? value.filter(isString) : [];
  const result: Record<string, string> = {};
  for (let index = 0; index + 1 < raw.length; index += 2) {
    const name = raw[index];
    const attribute = raw[index + 1];
    if (name !== undefined && attribute !== undefined) result[name.toLowerCase()] = attribute;
  }
  return result;
}

const HIDDEN_SECURITY_CODE = "•••";

function fileNameKey(value: string): string {
  return value
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "_")
    .replace(/^_|_$/gu, "");
}

export class CardValueScrub {
  readonly #numbers = new Map<string, { pattern: RegExp; replacement: string }>();
  #documentValues = new Map<string, RegExp>();
  #documentNameKeys = new Set<string>();
  #documentSecretShown = false;

  add(number: string, securityCode: string): void {
    const digits = number.replace(/[^0-9]/gu, "");
    if (digits.length >= 12 && !this.#numbers.has(digits)) {
      this.#numbers.set(digits, {
        pattern: new RegExp(`(?<![0-9])${[...digits].join("[\\s.\\-]*")}(?![0-9])`, "gu"),
        replacement: `•••• ${digits.slice(-4)}`,
      });
    }
    if (/^[0-9]{3,4}$/u.test(securityCode) && !this.#documentValues.has(securityCode))
      this.#documentValues.set(securityCode, new RegExp(`(?<![0-9])${securityCode}(?![0-9])`, "gu"));
  }

  addDocumentSecret(secret: string, shown: boolean, anyCase = false): void {
    this.#documentSecretShown ||= shown;
    const forms = [secret, encodeURIComponent(secret), new URLSearchParams({ v: secret }).toString().slice(2)];
    for (const value of new Set(forms)) {
      const nameKey = fileNameKey(value);
      if (nameKey) this.#documentNameKeys.add(nameKey);
      const key = anyCase ? `any-case:${value}` : value;
      if (!value || this.#documentValues.has(key)) continue;
      const escaped = value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
      const pattern = /^[0-9]+$/u.test(value)
        ? `(?<![0-9])${escaped}(?![0-9])`
        : value.length < 4
          ? `(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`
          : escaped;
      this.#documentValues.set(key, new RegExp(pattern, anyCase ? "giu" : "gu"));
    }
  }

  endDocument(): void {
    this.#documentValues = new Map();
    this.#documentNameKeys = new Set();
    this.#documentSecretShown = false;
  }

  fileNameHoldsSecret(name: string): boolean {
    const key = fileNameKey(name);
    return [...this.#documentNameKeys].some((secret) => key.includes(secret));
  }

  get documentSecretShown(): boolean {
    return this.#documentSecretShown;
  }

  get active(): boolean {
    return this.#numbers.size > 0 || this.#documentValues.size > 0;
  }

  text(value: string): string {
    let result = value;
    for (const { pattern, replacement } of this.#numbers.values()) result = result.replace(pattern, replacement);
    for (const pattern of this.#documentValues.values()) result = result.replace(pattern, HIDDEN_SECURITY_CODE);
    return result;
  }

  reveals(value: string): boolean {
    return this.active && this.text(value) !== value;
  }

  snapshot(snapshot: BrowserSnapshot, keep = KEEP_NOTHING): BrowserSnapshot {
    if (!this.active) return snapshot;
    const scrubbed: BrowserSnapshot = JSON.parse(JSON.stringify(snapshot), (_key, value: unknown) =>
      typeof value === "string" ? this.text(value) : value,
    );
    boundSerializedSnapshot(scrubbed, keep);
    return scrubbed;
  }
}
