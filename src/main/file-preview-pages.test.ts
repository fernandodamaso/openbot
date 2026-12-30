import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CHAT_BACKDROP_MOTION_MESSAGE,
  CHAT_BACKDROP_STATIC_PAUSE_STYLE,
  CHAT_BACKDROP_STATIC_REST_STYLE,
  chatBackdropFrameUrl,
  chatBackdropStaticFrameUrl,
  chatVisualAppTheme,
  chatVisualStandaloneUrl,
} from "@openbot/contracts/chat-visual";
import { PAGE_FILE_LIMIT } from "@openbot/contracts/input-limits";
import { afterEach, describe, expect, it } from "vitest";
import { FilePreviewPages } from "./file-preview-pages";
import { rendererOrigin } from "./trusted-renderer";

const htmlText = "<main>Preview</main><script>showPreview()</script>";
const html = new TextEncoder().encode(htmlText);

function previewFixture(capacity?: number) {
  const store = new FilePreviewPages(capacity);
  function publish(content = html) {
    const address = store.add("text/html", content, store.generation);
    if (!address) throw new Error("Expected an HTML preview address.");
    return new URL(address);
  }
  function fetchPage(url: URL, method = "GET") {
    return store.response(new Request(url.href, { method }));
  }
  async function fetchText(url: URL) {
    return (await fetchPage(url)).text();
  }
  return { store, publish, fetchPage, fetchText };
}

describe("workspace preview protocol", () => {
  it("isolates scripts and resolves document fragments only for a registered page", async () => {
    const { publish, fetchPage, fetchText } = previewFixture();
    const document = publish();
    const result = await fetchPage(document);
    expect(result.headers.get("content-security-policy")).toBe("sandbox allow-scripts allow-forms");
    expect(result.headers.has("access-control-allow-origin")).toBe(false);
    expect(await result.text()).toContain(htmlText);
    expect(await fetchText(new URL("#theme=dark", document))).toContain(htmlText);

    const blocked = [
      new URL("unknown", document),
      new URL("/etc/passwd", document),
      new URL("%2e%2e%2fprivate.html", document),
      new URL(`openbot-visual://file${document.pathname}`),
      new URL("?path=/private.html", document),
    ];
    for (const url of blocked) {
      expect((await fetchPage(url)).status, url.href).toEqual(404);
    }
  });

  it("shows an app with its own style at the standalone address, and refuses each other query", async () => {
    const { publish, fetchPage } = previewFixture();
    const document = publish();
    const result = await fetchPage(new URL(chatVisualStandaloneUrl(document.href)));
    expect(result.status).toBe(200);
    expect(result.headers.get("content-security-policy")).toBe("sandbox allow-scripts allow-forms");
    const page = await result.text();
    expect(page).toContain("showPreview()");
    expect(page).not.toContain('<style id="openbot-visual-base"');
    for (const query of ["?standalone=2", "?standalone=1&path=/private.html", "?standalone="])
      expect((await fetchPage(new URL(query, document))).status, query).toBe(404);
  });

  it("injects backdrop pause support only for valid backdrop query parameters", async () => {
    const { publish, fetchPage } = previewFixture();
    const document = publish();

    const scripted = await fetchPage(new URL(chatBackdropFrameUrl(document.href, chatVisualAppTheme("dark"))));
    expect(scripted.status).toBe(200);
    expect(scripted.headers.get("content-security-policy")).toBe("sandbox allow-scripts allow-forms");
    expect(await scripted.text()).toContain(CHAT_BACKDROP_MOTION_MESSAGE);

    const staticStill = await fetchPage(new URL(chatBackdropStaticFrameUrl(document.href, "dark", true)));
    expect(staticStill.status).toBe(200);
    expect(staticStill.headers.get("content-security-policy")).toContain("sandbox;");
    const staticStillText = await staticStill.text();
    expect(staticStillText).toContain(CHAT_BACKDROP_STATIC_PAUSE_STYLE);
    expect(staticStillText).not.toContain(CHAT_BACKDROP_MOTION_MESSAGE);

    const staticActive = await fetchPage(new URL(chatBackdropStaticFrameUrl(document.href, "dark", false)));
    expect(staticActive.status).toBe(200);
    const staticActiveText = await staticActive.text();
    expect(staticActiveText).toContain(CHAT_BACKDROP_STATIC_REST_STYLE);
    expect(staticActiveText).not.toContain(CHAT_BACKDROP_STATIC_PAUSE_STYLE);

    for (const query of [
      "?backdrop=still",
      "?backdrop=rest",
      "?backdrop=bridge&path=/private.html",
      "?static=1&backdrop=bridge",
    ]) {
      expect((await fetchPage(new URL(query, document))).status, query).toBe(404);
    }
  });

  it("applies both the HTML size limit and the media type check before reserving space", async () => {
    const { store, publish, fetchText } = previewFixture(1);
    const oversized = new Uint8Array(PAGE_FILE_LIMIT + 1);
    for (const [type, content] of [
      ["image/svg+xml", html],
      ["text/plain", html],
      ["text/html", oversized],
    ] as const) {
      expect(store.add(type, content, store.generation), type).toBeUndefined();
    }
    expect(await fetchText(publish())).toContain(htmlText);
  });

  it("copies the input and waits for an explicit release when full", async () => {
    const { store, publish, fetchPage, fetchText } = previewFixture(2);
    const source = new Uint8Array(html);
    const first = publish(source);
    source.fill(0);
    const second = publish();
    expect(await fetchText(first)).toContain(htmlText);
    expect(store.add("text/html", html, store.generation)).toBeUndefined();
    for (const url of [first, second]) expect(await fetchText(url)).toContain(htmlText);
    store.release(first.href);
    expect((await fetchPage(first)).status).toEqual(404);
    expect(await fetchText(publish())).toContain(htmlText);
    expect(await fetchText(second)).toContain(htmlText);
  });

  it("returns 404 for POST and for GET after release", async () => {
    const { store, publish, fetchPage } = previewFixture();
    const url = publish();
    expect((await fetchPage(url, "POST")).status).toEqual(404);
    store.release(url.href);
    expect((await fetchPage(url)).status).toEqual(404);
  });

  it("reclaims the last slot and revokes each URL on renderer replacement", async () => {
    const { store, publish, fetchPage } = previewFixture(1);
    for (let count = 10; count > 0; count--) {
      const current = publish();
      expect((await fetchPage(current)).status).toEqual(200);
      store.clear();
      expect((await fetchPage(current)).status).toEqual(404);
    }
  });

  it("ignores delayed completion and repeated release from a previous renderer", async () => {
    const { store, publish, fetchPage } = previewFixture(1);
    const pending = store.generation;
    const stale = publish();
    store.clear();
    store.clear();
    expect(store.add("text/html", html, pending)).toBeUndefined();
    const live = publish();
    for (let i = 0; i < 2; i++) store.release(stale.href);
    expect((await fetchPage(live)).status).toEqual(200);
  });

  describe("files next to a local HTML file (#11088)", () => {
    let root: string | undefined;
    afterEach(async () => {
      if (root) await rm(root, { recursive: true, force: true });
      root = undefined;
    });

    async function reviewFolder() {
      root = await realpath(await mkdtemp(join(tmpdir(), "openbot-preview-")));
      const folder = join(root, "review");
      await mkdir(join(folder, "images"), { recursive: true });
      await mkdir(join(folder, ".state"));
      await writeFile(join(folder, "images", "01 \u5ba1.png"), "png");
      await writeFile(join(folder, "style.css"), "img{width:1px}");
      await writeFile(join(folder, ".hidden.png"), "hidden");
      await writeFile(join(folder, ".state", "token.png"), "token");
      await writeFile(join(folder, "config.js"), "const key = 'secret';");
      await writeFile(join(root, "outside.png"), "outside");
      await symlink(join(root, "outside.png"), join(folder, "escape.png"));
      await symlink(join(folder, ".state", "token.png"), join(folder, "alias.png"));
      return folder;
    }

    it("serves images and styles under the folder at the page address, with a base for relative links", async () => {
      const pages = new FilePreviewPages();
      const address = pages.add("text/html", html, pages.generation, await reviewFolder()) ?? "";
      expect(await (await pages.response(new Request(address))).text()).toContain(`<base href="${address}/">`);
      const image = await pages.response(new Request(new URL("images/01%20%E5%AE%A1.png", `${address}/`).href));
      expect(image.status).toBe(200);
      expect(image.headers.get("Content-Type")).toBe("image/png");
      expect(image.headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(image.headers.get("Access-Control-Allow-Origin")).toBeNull();
      expect(await image.text()).toBe("png");
      const style = await pages.response(new Request(`${address}/style.css?v=2`));
      expect(style.headers.get("Content-Type")).toBe("text/css; charset=utf-8");
    });

    it("refuses paths outside the folder, hidden files, links that leave the folder and other file types", async () => {
      const pages = new FilePreviewPages();
      const address = pages.add("text/html", html, pages.generation, await reviewFolder()) ?? "";
      for (const path of [
        "../outside.png",
        "%2e%2e/outside.png",
        "images/..%2f..%2foutside.png",
        "images%5c..%5c..%5coutside.png",
        "escape.png",
        "alias.png",
        ".hidden.png",
        ".state/token.png",
        "config.js",
        "images",
        "images//01.png",
        "missing.png",
      ]) {
        const response = await pages.response(new Request(`${address}/${path}`));
        expect(response.status, path).toBe(404);
      }
      expect((await pages.response(new Request(`${address}/style.css`, { method: "POST" }))).status).toBe(404);
      pages.release(address);
      expect((await pages.response(new Request(`${address}/style.css`))).status).toBe(404);
    });

    it("shows a neighbouring HTML file with the sandbox and remote content policy of the opened page (#43963)", async () => {
      const pages = new FilePreviewPages();
      const folder = await reviewFolder();
      await writeFile(join(folder, "index.html"), htmlText);
      await writeFile(join(folder, ".hidden.html"), htmlText);
      await writeFile(join(folder, "large.html"), new Uint8Array(PAGE_FILE_LIMIT + 1));
      await writeFile(join(root ?? "", "outside.html"), htmlText);
      await symlink(join(root ?? "", "outside.html"), join(folder, "escape.html"));
      const address = pages.add("text/html", html, pages.generation, folder) ?? "";
      const open = (path: string) => pages.response(new Request(`${address}${path}`));
      const policy = async (path: string) => (await open(path)).headers.get("Content-Security-Policy");

      const scripted = await policy("");
      const onlyInOpenBot = `frame-ancestors ${rendererOrigin()}`;
      expect(await policy("/index.html")).toBe(`${scripted}, ${onlyInOpenBot}`);
      expect(await (await open("/index.html")).text()).toContain(htmlText);
      const withoutScripts = await policy("?static=1&appearance=dark");
      expect(withoutScripts).not.toBe(scripted);
      expect(await policy("/index.html")).toBe(`${withoutScripts}, ${onlyInOpenBot}`);
      for (const path of ["/%2e%2e/outside.html", "/escape.html", "/.hidden.html", "/large.html", "/missing.html"])
        expect((await open(path)).status, path).toBe(404);
      pages.release(address);
      expect((await open("/index.html")).status).toBe(404);
    });

    it("gives no files and no base to a page without a folder, or to a page with its own base address", async () => {
      const pages = new FilePreviewPages();
      const folder = await reviewFolder();
      const plain = pages.add("text/html", html, pages.generation) ?? "";
      expect(await (await pages.response(new Request(plain))).text()).not.toContain("<base");
      expect((await pages.response(new Request(`${plain}/style.css`))).status).toBe(404);
      const own = new TextEncoder().encode('<head><base href="https://example.com/"></head><img src="a.png">');
      const based = pages.add("text/html", own, pages.generation, folder) ?? "";
      const text = await (await pages.response(new Request(based))).text();
      expect(text).not.toContain(`<base href="${based}/">`);
      expect(text).toContain('<base href="https://example.com/">');
      const target = new TextEncoder().encode('<head><base target="_blank"></head><img src="a.png">');
      const targeted = pages.add("text/html", target, pages.generation, folder) ?? "";
      expect(await (await pages.response(new Request(targeted))).text()).toContain(`<base href="${targeted}/">`);
    });
  });
});
