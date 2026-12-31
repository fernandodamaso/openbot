const MASK_KEY = 'Symbol.for("openbot.cardMask")';

const CARD_MASK = `
  const mask = globalThis[${MASK_KEY}] ?? (() => {
    const HIDDEN = "-webkit-text-security";
    const FIELDS = "input, textarea";
    const SILENT = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE"]);
    const fields = new Set();
    const echoes = new Set();
    const cards = [];
    const roots = new Set();
    const enforce = (element) => {
      const { style } = element;
      if (style.getPropertyValue(HIDDEN) !== "disc" || style.getPropertyPriority(HIDDEN) !== "important")
        style.setProperty(HIDDEN, "disc", "important");
    };
    const styles = new MutationObserver((changes) => {
      for (const { target } of changes) if (fields.has(target) || echoes.has(target)) enforce(target);
    });
    const hide = (element, kept) => {
      if (kept.has(element) || !element.style) return;
      kept.add(element);
      enforce(element);
      styles.observe(element, { attributes: true, attributeFilter: ["style"] });
    };
    const heldBy = (value) => {
      const text = value.trim();
      return cards.some(({ number, code }) => number.test(text) || (code !== "" && text === code));
    };
    const checkFields = () => {
      for (const root of roots)
        for (const field of root.querySelectorAll(FIELDS)) if (heldBy(field.value)) hide(field, fields);
    };
    const texts = (root) => {
      const found = [];
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.nodeType === Node.ELEMENT_NODE) {
          if (node.shadowRoot) watch(node.shadowRoot);
          continue;
        }
        const parent = node.parentElement ?? root.host;
        if (parent && !SILENT.has(parent.tagName) && node.data.trim() !== "") found.push({ parent, text: node.data });
      }
      return found;
    };
    const checkTexts = (root, shown) => {
      const nodes = texts(root);
      let joined = "";
      const starts = nodes.map(({ text }) => {
        const start = joined.length;
        joined += text;
        return start;
      });
      for (const { number, code, codeInText } of cards) {
        for (const match of joined.matchAll(new RegExp(number, "g")))
          for (const [index, node] of nodes.entries())
            if (starts[index] < match.index + match[0].length && starts[index] + node.text.length > match.index)
              shown.add(node.parent);
        if (code === "") continue;
        for (const [index, node] of nodes.entries()) {
          if (codeInText.test(node.text)) shown.add(node.parent);
          const digits = nodes.slice(index, index + code.length);
          if (digits.length === code.length && digits.every(({ text }, at) => text.trim() === code[at]))
            for (const { parent } of digits) shown.add(parent);
        }
      }
    };
    const check = () => {
      if (cards.length === 0) return;
      for (const root of roots) if (root.host && !root.host.isConnected) roots.delete(root);
      const shown = new Set();
      for (const root of roots) checkTexts(root, shown);
      checkFields();
      for (const element of shown) hide(element, echoes);
      for (const element of echoes) {
        if (shown.has(element)) continue;
        echoes.delete(element);
        if (!fields.has(element)) element.style.removeProperty(HIDDEN);
      }
    };
    const pages = new MutationObserver(check);
    const watch = (root) => {
      if (roots.has(root)) return;
      roots.add(root);
      pages.observe(root, { subtree: true, childList: true, characterData: true });
    };
    const afterFrameCallbacks = new ResizeObserver(checkFields);
    const checkBeforePaint = () => {
      requestAnimationFrame(checkBeforePaint);
      afterFrameCallbacks.disconnect();
      if (document.documentElement) afterFrameCallbacks.observe(document.documentElement);
    };
    const holdsSelection = () => {
      for (const field of fields) if (field.isConnected && field.getRootNode().activeElement === field) return true;
      const selection = getSelection();
      return !!selection && [...echoes].some((element) => selection.containsNode(element, true));
    };
    const keep = (event) => {
      if (!fields.has(event.composedPath()[0]) && !holdsSelection()) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    for (const type of ["copy", "cut", "dragstart"]) addEventListener(type, keep, true);
    const created = {
      hideField: (field) => hide(field, fields),
      watchCard: (number, code) => {
        const separated = [...number].join("[\\\\s.\\\\-]*");
        if (cards.length === 0) requestAnimationFrame(checkBeforePaint);
        if (!cards.some((card) => card.number.source === separated && card.code === code))
          cards.push({
            number: new RegExp(separated),
            code,
            codeInText: new RegExp("(?<![0-9])" + code + "(?![0-9])"),
          });
        watch(document);
        check();
      },
      holdsSelection,
    };
    Object.defineProperty(globalThis, ${MASK_KEY}, { value: created });
    return created;
  })();`;

export const HIDE_CARD_FIELD_FUNCTION = `function() {${CARD_MASK}
  mask.hideField(this);
  return self.origin;
}`;

export const WATCH_CARD_FUNCTION = `function(cards) {${CARD_MASK}
  for (const { number, securityCode } of cards) mask.watchCard(number, securityCode);
  return self.origin;
}`;

export const CARD_MASK_HOLDS_SELECTION = `doc.defaultView?.[${MASK_KEY}]?.holdsSelection() === true`;

interface MaskedCard {
  number: string;
  securityCode: string;
}

export interface CardMask {
  origins: Set<string>;
  cards: MaskedCard[];
}
