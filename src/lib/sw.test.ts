/// <reference types="node" />
/**
 * Service worker security and offline caching invariants (`public/sw.js`).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";

interface ListenerMap {
  install?: (e: { waitUntil: (p: Promise<unknown>) => void }) => void;
  activate?: (e: { waitUntil: (p: Promise<unknown>) => void }) => void;
  fetch?: (e: { request: Request; respondWith: (p: Promise<Response>) => void }) => void;
}

function loadSw(opts: { fetchImpl?: typeof fetch; initialCaches?: Record<string, Record<string, Response>> } = {}) {
  const listeners: ListenerMap = {};
  const stores = new Map<string, Map<string, Response>>();
  for (const [name, entries] of Object.entries(opts.initialCaches ?? {})) {
    stores.set(name, new Map(Object.entries(entries)));
  }

  const caches = {
    open: vi.fn(async (name: string) => {
      let map = stores.get(name);
      if (!map) {
        map = new Map<string, Response>();
        stores.set(name, map);
      }
      return {
        addAll: vi.fn(async (urls: string[]) => {
          for (const u of urls) map.set(u, new Response("cached", { status: 200 }));
        }),
        put: vi.fn(async (req: Request | string, res: Response) => {
          const k = typeof req === "string" ? req : new URL(req.url).pathname;
          map.set(k, res);
        }),
        match: vi.fn(async (req: Request | string) => {
          const k = typeof req === "string" ? req : new URL(req.url).pathname;
          return map.get(k);
        }),
        keys: vi.fn(async () => [...map.keys()].map((k) => new Request(`https://shwaas.test${k}`))),
        delete: vi.fn(async (req: Request | string) => {
          const k = typeof req === "string" ? req : new URL(req.url).pathname;
          return map.delete(k);
        }),
      };
    }),
    keys: vi.fn(async () => [...stores.keys()]),
    delete: vi.fn(async (name: string) => stores.delete(name)),
  };

  const swScope = {
    location: { origin: "https://shwaas.test" },
    addEventListener: (type: keyof ListenerMap, fn: never) => {
      listeners[type] = fn;
    },
    skipWaiting: vi.fn(async () => undefined),
    clients: { claim: vi.fn(async () => undefined) },
  };

  const code = readFileSync(join(process.cwd(), "public/sw.js"), "utf8");
  vm.runInNewContext(code, {
    self: swScope,
    caches,
    fetch: opts.fetchImpl ?? vi.fn(),
    URL,
    Response,
    Request,
  });

  return { listeners, stores, caches, swScope };
}

function basicResponse(body: string, contentType: string, status = 200): Response {
  const res = new Response(body, { status, headers: { "content-type": contentType } });
  Object.defineProperty(res, "type", { value: "basic" });
  return res;
}

describe("service worker (public/sw.js)", () => {
  it("precaches the app shell on install and cleans up old caches on activate", async () => {
    const { listeners, stores, swScope } = loadSw({
      initialCaches: { "shwaas-old-v0": { "/": new Response("old") } },
    });

    let wait: Promise<unknown> | undefined;
    listeners.install?.({
      waitUntil: (p) => {
        wait = p;
      },
    });
    await wait;
    expect([...(stores.get("shwaas-shell-v1")?.keys() ?? [])]).toEqual(["/", "/icon.svg", "/manifest.webmanifest"]);
    expect(swScope.skipWaiting).toHaveBeenCalled();

    listeners.activate?.({
      waitUntil: (p) => {
        wait = p;
      },
    });
    await wait;
    expect(stores.has("shwaas-old-v0")).toBe(false);
    expect(swScope.clients.claim).toHaveBeenCalled();
  });

  it("ignores cross-origin, non-GET, and suspicious asset paths", () => {
    const { listeners } = loadSw();
    const respondWith = vi.fn();

    listeners.fetch?.({
      request: new Request("https://shwaas.test/plan", { method: "POST" }),
      respondWith,
    });
    listeners.fetch?.({
      request: new Request("https://generativelanguage.googleapis.com/v1beta/models"),
      respondWith,
    });
    listeners.fetch?.({
      request: new Request("https://shwaas.test/assets/app.js?evil=1"),
      respondWith,
    });
    expect(respondWith).not.toHaveBeenCalled();
  });

  it("uses network-first for navigation and falls back to cached shell offline", async () => {
    const net = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(basicResponse("<html>fresh</html>", "text/html"))
      .mockRejectedValueOnce(new TypeError("offline"));
    const { listeners } = loadSw({ fetchImpl: net });

    const navReq = () => {
      const req = new Request("https://shwaas.test/plan");
      Object.defineProperty(req, "mode", { value: "navigate" });
      return req;
    };

    let resPromise: Promise<Response> | undefined;
    listeners.fetch?.({
      request: navReq(),
      respondWith: (p) => {
        resPromise = p;
      },
    });
    expect(await (await resPromise)?.text()).toBe("<html>fresh</html>");

    listeners.fetch?.({
      request: navReq(),
      respondWith: (p) => {
        resPromise = p;
      },
    });
    expect(await (await resPromise)?.text()).toBe("<html>fresh</html>");
  });

  it("never caches HTML fallback responses under /assets/", async () => {
    const net = vi.fn<typeof fetch>().mockResolvedValue(basicResponse("<html>not-js</html>", "text/html"));
    const { listeners, stores } = loadSw({ fetchImpl: net });

    let resPromise: Promise<Response> | undefined;
    listeners.fetch?.({
      request: new Request("https://shwaas.test/assets/missing-123.js"),
      respondWith: (p) => {
        resPromise = p;
      },
    });
    await resPromise;
    expect(stores.get("shwaas-assets-v1")?.size ?? 0).toBe(0);
  });

  it("caches valid JS assets and hits cache on repeat requests", async () => {
    const net = vi.fn<typeof fetch>().mockResolvedValue(basicResponse("console.log(1)", "application/javascript"));
    const { listeners, stores } = loadSw({ fetchImpl: net });

    const assetReq = () => new Request("https://shwaas.test/assets/app-abc123.js");
    let resPromise: Promise<Response> | undefined;
    listeners.fetch?.({
      request: assetReq(),
      respondWith: (p) => {
        resPromise = p;
      },
    });
    expect(await (await resPromise)?.text()).toBe("console.log(1)");
    expect(stores.get("shwaas-assets-v1")?.has("/assets/app-abc123.js")).toBe(true);

    listeners.fetch?.({
      request: assetReq(),
      respondWith: (p) => {
        resPromise = p;
      },
    });
    expect(await (await resPromise)?.text()).toBe("console.log(1)");
    expect(net).toHaveBeenCalledTimes(1);
  });

  it("trims oldest cached assets once MAX_ASSETS is exceeded", async () => {
    const initial: Record<string, Response> = {};
    for (let i = 0; i < 82; i++) initial[`/assets/old-${i}.js`] = basicResponse("", "application/javascript");
    const net = vi.fn<typeof fetch>().mockResolvedValue(basicResponse("new", "application/javascript"));
    const { listeners, stores } = loadSw({ fetchImpl: net, initialCaches: { "shwaas-assets-v1": initial } });

    let resPromise: Promise<Response> | undefined;
    listeners.fetch?.({
      request: new Request("https://shwaas.test/assets/newest-1.js"),
      respondWith: (p) => {
        resPromise = p;
      },
    });
    await resPromise;
    await new Promise((r) => setTimeout(r, 0));
    expect(stores.get("shwaas-assets-v1")?.size).toBe(80);
    expect(stores.get("shwaas-assets-v1")?.has("/assets/newest-1.js")).toBe(true);
  });
});
