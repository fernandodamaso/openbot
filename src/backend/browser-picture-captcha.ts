export const FIND_PICTURE_CAPTCHA = String.raw`() => {
  const MAX_SCAN_ELEMENTS = 5000;
  const MAX_CHECKED_PICTURES = 300;
  const MAX_PICTURES = 100;
  const MAX_FIELDS = 100;
  const pictureWords = /(?<!(?<![a-z])(?:re|h)[- ]?)captcha|图形验证码|圖形驗證碼|图片验证码|圖片驗證碼/i;
  const fieldWords = /(characters|letters|text|code|digits|numbers) (as |that )?(you see |shown |displayed |appear )?(in|from|on) (the|this) (image|picture)/i;
  const accountWords = /user ?name|user ?id|e-?mail|phone|mobile|one-time-code|用户名|用戶名|账号|帳號|邮箱|郵箱|手机|手機/i;
  const accountName = /^(user|login|account|email|tel)$/i;
  const namesPicture = (words) => pictureWords.test(words.replace(/([a-z0-9])([A-Z])/g, "$1 $2"));
  const describe = (element, names) => names.map((name) => element.getAttribute(name) || "").join(" ");
  const shown = (element) => element.checkVisibility({ visibilityProperty: true, opacityProperty: true });
  const rectCache = new Map();
  const rectOf = (element) => {
    let rect = rectCache.get(element);
    if (!rect) {
      rect = element.getBoundingClientRect();
      rectCache.set(element, rect);
    }
    return rect;
  };
  const gap = (left, right) => {
    const a = rectOf(left);
    const b = rectOf(right);
    return Math.max(a.left - b.right, b.left - a.right, a.top - b.bottom, b.top - a.bottom, 0);
  };
  const pictures = [];
  const fields = [];
  const seen = new Set();
  let checkedPictures = 0;
  const inspect = (element) => {
    if (seen.has(element)) return;
    seen.add(element);
    const tag = element.localName;
    if (tag === "img" || tag === "canvas" || tag === "svg" || (tag === "input" && element.type === "image")) {
      if (pictures.length >= MAX_PICTURES || checkedPictures >= MAX_CHECKED_PICTURES) return;
      checkedPictures += 1;
      const rect = rectOf(element);
      if (rect.width >= 40 && rect.width <= 500 && rect.height >= 20 && rect.height <= 200 && shown(element)) {
        pictures.push(element);
      }
      return;
    }
    if (tag === "input" && fields.length < MAX_FIELDS) {
      if (!["text", "tel", "number"].includes(element.type) || element.disabled || element.readOnly) return;
      const rect = rectOf(element);
      if (rect.width > 20 && rect.height > 10 && shown(element)) fields.push(element);
    }
  };
  const walkRoot = (root, budget) => {
    if (!root || budget <= 0) return 0;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    let visited = 0;
    inspect(root);
    let node;
    while ((node = walker.nextNode()) && visited < budget) {
      visited += 1;
      inspect(node);
      if (pictures.length >= MAX_PICTURES && fields.length >= MAX_FIELDS) break;
    }
    return visited;
  };
  const passwordContainers = new Set();
  for (const input of document.getElementsByTagName("input")) {
    if (passwordContainers.size >= 10) break;
    if (input.type !== "password") continue;
    const rect = rectOf(input);
    if (rect.width <= 0 || rect.height <= 0 || !shown(input)) continue;
    const container =
      input.closest("form, [role='dialog'], dialog") ||
      input.parentElement?.parentElement ||
      input.parentElement;
    if (container) passwordContainers.add(container);
  }
  for (const form of document.forms) {
    if (passwordContainers.size >= 10) break;
    if (form.querySelector("input[type='password']")) passwordContainers.add(form);
  }
  let remaining = MAX_SCAN_ELEMENTS;
  for (const container of passwordContainers) {
    remaining -= walkRoot(container, Math.min(remaining, 1000));
    if (remaining <= 0) break;
  }
  if (remaining > 0) walkRoot(document.body || document.documentElement, remaining);
  if (pictures.length === 0) return null;
  const isMarked = (picture) =>
    namesPicture(describe(picture, ["id", "class", "name", "alt", "title", "src"]).slice(0, 2000));
  const wordsOf = (field) =>
    (describe(field, ["id", "name", "placeholder", "aria-label", "title"]) + " " +
      [...(field.labels || [])].map((label) => label.textContent || "").join(" ")).replace(/\s+/g, " ");
  const isAccountField = (field) =>
    accountWords.test(wordsOf(field).replace(/[_-]/g, " ") + " " + field.autocomplete) ||
    [field.id, field.name, field.autocomplete].some((name) => accountName.test(name));
  const fieldBeside = (picture) => {
    const candidates = fields.filter((field) => gap(picture, field) <= 100 && !isAccountField(field));
    if (candidates.length === 0) return undefined;
    let container = picture.parentElement;
    while (container && !candidates.some((field) => container.contains(field))) container = container.parentElement;
    const inside = candidates.filter((field) => container && container.contains(field));
    const after = (field) => picture.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING;
    return inside.find(after) || inside[inside.length - 1];
  };
  for (const field of fields) {
    const words = wordsOf(field);
    if (!namesPicture(words) && !fieldWords.test(words)) continue;
    const distance = (picture) => Math.min(...[field, ...(field.labels || [])].map((part) => gap(picture, part)));
    const beside = pictures.filter((picture) => distance(picture) <= 100).sort((left, right) => distance(left) - distance(right));
    const picture = beside.find(isMarked) || beside[0];
    if (picture) return { picture, field, marked: isMarked(picture) };
  }
  for (const picture of pictures.filter(isMarked)) {
    const field = fieldBeside(picture);
    if (field) return { picture, field, marked: true };
  }
  return null;
}`;
