import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { createServer as createHttpServer } from "node:http";
import { createServer } from "vite";
import React from "react";
import { act, create } from "react-test-renderer";

let vite;
let http;
let service;
let apiClient;
let useProcessingOrders;
let OrdersDashboard;
let useOrderSearch;
let useOrderCompletion;
let renderer;
let latest;
let requests;
let respond;
let tenant = 0;
const originalWindow = globalThis.window;
const originalStorage = globalThis.localStorage;
const originalDocument = globalThis.document;
const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
const intervals = new Set();
const storage = new Map();
const fixture = { settings: null, options: [] };
globalThis.__ordersRefreshTest = fixture;

const order = (id, status = "processing") => ({
  id, status, line_items: [], date_created_gmt: "2026-09-28T06:00:00",
});
const json = (response, body, status = 200) => {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(JSON.stringify(body));
};
const settle = async (predicate) => {
  const deadline = Date.now() + 2000;
  while (!predicate()) {
    if (Date.now() > deadline) assert.fail("Timed out waiting for the order request");
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
  }
};

before(async () => {
  globalThis.window = new EventTarget();
  window.history = { pushState() {} };
  window.setInterval = (callback) => { intervals.add(callback); return callback; };
  window.clearInterval = (callback) => intervals.delete(callback);
  globalThis.document = new EventTarget();
  document.visibilityState = "visible";
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { onLine: true } });
  globalThis.localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  };
  http = createHttpServer((request, response) => {
    requests.push({ method: request.method, url: request.url });
    respond(request, response);
  });
  await new Promise((resolve) => http.listen(0, "127.0.0.1", resolve));
  vite = await createServer({
    appType: "custom", logLevel: "silent", server: { middlewareMode: true },
    ssr: { noExternal: ["react-hot-toast", "react-firebase-hooks", "framer-motion"] },
    plugins: [{
      name: "orders-test-boundaries",
      enforce: "pre",
      resolveId(id) {
        if (["framer-motion", "react-firebase-hooks/auth", "react-hot-toast"].includes(id)) return `\0test:${id}`;
      },
      load(id) {
        const path = id.replaceAll("\\", "/");
        if (id === "\0test:react-hot-toast") return `
          export const toast = { loading() {}, success() {}, error() {} };`;
        if (id === "\0test:react-firebase-hooks/auth") return `
          export const useAuthState = () => [globalThis.__ordersRefreshTest.user, false];`;
        if (id === "\0test:framer-motion") return `
          import React from 'react';
          export const AnimatePresence = ({children}) => children;
          export const motion = { div: ({children, ...props}) => React.createElement('div', props, children) };`;
        if (path.endsWith("/config/firebase.ts")) return `export const auth = {};`;
        if (path.endsWith("/services/auth/woo-auth.ts")) return `export const resetUserOneTimeToken = () => {};`;
        if (path.endsWith("/services/analytics.ts")) return `export const analytics = { identify() {} };`;
        if (path.endsWith("/hooks/useSuperOrder.ts")) return `export const useSuperOrder = () => ({});`;
        for (const name of ["OrderSearch", "ProcessingOrdersCounter", "StatusFilter", "OrdersList",
          "SuperOrderModal", "LoadingState", "EmptyState", "AppInfoStatus", "OrderDetails", "FloatingTipMessage"]) {
          if (path.endsWith('/' + name + '.tsx')) return `
            import React from 'react';
            export const ${name} = props => React.createElement('${name}', props);`;
        }
        if (path.endsWith("/services/api/config.ts")) return `
          export const getApiConfig = () => globalThis.__ordersRefreshTest.config;`;
        if (path.endsWith("/services/settings/index.ts")) return `
          export const settingsStorage = { get: () => globalThis.__ordersRefreshTest.settings };`;
        if (path.endsWith("/hooks/useSettings.ts")) return `
          export const useSettings = () => ({ settings: globalThis.__ordersRefreshTest.settings,
            user: globalThis.__ordersRefreshTest.user, orderStatuses: globalThis.__ordersRefreshTest.statuses ?? [] });`;
        if (path.endsWith("/hooks/useGetFirebaseMetadata.ts")) return `
          export const useGetFirebaseMetadata = () => ({ options: globalThis.__ordersRefreshTest.options });`;
        if (path.endsWith("/utils/error.ts")) return `export const showErrorToast = () => {};`;
      },
    }],
  });
  service = await vite.ssrLoadModule("/src/services/orders/orders.service.ts");
  ({ apiClient } = await vite.ssrLoadModule("/src/services/api/client.ts"));
  ({ useProcessingOrders } = await vite.ssrLoadModule("/src/hooks/useProcessingOrders.ts"));
  ({ OrdersDashboard } = await vite.ssrLoadModule("/src/components/dashboard/OrdersDashboard.tsx"));
  ({ useOrderSearch } = await vite.ssrLoadModule("/src/hooks/orders/useOrderSearch.ts"));
  ({ useOrderCompletion } = await vite.ssrLoadModule("/src/hooks/useOrderCompletion.ts"));
});

beforeEach(async () => {
  if (renderer) await act(async () => renderer.unmount());
  renderer = null;
  latest = null;
  storage.clear();
  storage.set("selectedOrderStatus", '"processing"');
  fixture.settings = { authType: "woo", storeUrl: `tenant-${++tenant}.invalid` };
  fixture.user = { uid: `user-${tenant}` };
  fixture.statuses = [];
  document.visibilityState = "visible";
  navigator.onLine = true;
  fixture.config = {
    platform: "woo", baseUrl: `http://127.0.0.1:${http.address().port}/${tenant}`,
    headers: { "Content-Type": "application/json" },
  };
  requests = [];
  respond = (_request, response) => json(response, [order(1)]);
});

after(async () => {
  if (renderer) await act(async () => renderer.unmount());
  await vite?.close();
  http?.closeAllConnections();
  await new Promise((resolve) => http.close(resolve));
  globalThis.window = originalWindow;
  globalThis.localStorage = originalStorage;
  globalThis.document = originalDocument;
  if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator);
  else delete globalThis.navigator;
  delete globalThis.__ordersRefreshTest;
});

test("forced refresh reads the server even inside the 30-second cache window", async () => {
  await service.getFilteredOrdersPage("processing");
  respond = (_request, response) => json(response, []);
  const page = await service.getFilteredOrdersPage("processing", undefined, undefined, { forceRefresh: true });
  assert.equal(page.orders.length, 0);
  assert.equal(requests.length, 2);
});

test("confirmed status changes invalidate the real list and detail cache keys", async () => {
  await service.getFilteredOrdersPage("processing");
  respond = (request, response) => json(response,
    request.method === "POST" ? order(1, "s3-packed") : request.url.endsWith('/orders/1') ? order(1) : []);
  const saved = await service.updateOrderStatus("1", "s3-packed");
  assert.equal(saved.status, "s3-packed");
  assert.equal((await service.getFilteredOrdersPage("processing")).orders.length, 0);
});

test("HTTP failures keep their status instead of masquerading as network failures", async () => {
  respond = (_request, response) => json(response, { message: "temporarily unavailable" }, 503);
  await assert.rejects(apiClient({ method: "GET", path: "/orders" }),
    (error) => error.details?.responseStatus === 503);
});

test("invalid successful responses cannot silently turn into an empty order list", async () => {
  respond = (_request, response) => json(response, { error: "upstream unavailable" });
  await assert.rejects(service.getFilteredOrdersPage("processing"));
});

test("a picking queue is loaded whole, past the first fifteen orders", async () => {
  const queue = Array.from({ length: 60 }, (_, index) => order(100 - index));
  respond = (request, response) => {
    const url = new URL(request.url, "http://test.invalid");
    const size = Number(url.searchParams.get("per_page"));
    const start = (Number(url.searchParams.get("page") ?? 1) - 1) * size;
    response.writeHead(200, { "Content-Type": "application/json", "X-WP-Total": String(queue.length) });
    response.end(JSON.stringify(queue.slice(start, start + size)));
  };
  const page = await service.getFilteredOrdersPage("processing", undefined, undefined, { forceRefresh: true });
  assert.equal(page.orders.length, 60);
  assert.equal(page.total, 60);
  assert.equal(page.orders.at(-1).id, 41);
  assert.equal(requests.length, 2);
});

function Orders({ status }) { latest = useProcessingOrders(status); return null; }
const mountOrders = async (status) => {
  await act(async () => { renderer = create(React.createElement(Orders, { status })); });
  await settle(() => !latest.isLoading);
};

test("refresh failure preserves the list and stays visible until a successful retry", async () => {
  await mountOrders();
  assert.equal(latest.orders.length, 1);
  respond = (_request, response) => json(response, { message: "unavailable" }, 503);
  await act(async () => { await latest.refetch(true); });
  assert.ok(latest.error);
  assert.equal(latest.orders.length, 1);
  let finish;
  respond = (_request, response) => { finish = () => json(response, []); };
  let pending;
  await act(async () => { pending = latest.refetch(true); });
  await settle(() => Boolean(finish));
  assert.ok(latest.error, "starting a retry must not clear the warning");
  assert.ok(latest.isRefetching);
  await act(async () => { finish(); await pending; });
  assert.equal(latest.error, null);
  assert.equal(latest.orders.length, 0);
});

test("a page reload fetches fresh server state despite another mounted consumer's cache", async () => {
  await mountOrders();
  await act(async () => renderer.unmount());
  respond = (_request, response) => json(response, []);
  await mountOrders();
  assert.equal(latest.orders.length, 0);
  assert.equal(requests.length, 2);
});

test("a late read cannot overwrite a newer forced response in the shared cache", async () => {
  let finishOld;
  respond = (_request, response) => { finishOld = () => json(response, [order(1)]); };
  const oldRequest = service.getFilteredOrdersPage("processing");
  await settle(() => Boolean(finishOld));
  respond = (_request, response) => json(response, []);
  await service.getFilteredOrdersPage("processing", undefined, undefined, { forceRefresh: true });
  finishOld();
  await oldRequest;
  assert.equal((await service.getFilteredOrdersPage("processing")).orders.length, 0);
  assert.equal(requests.length, 2);
});

test("a status write with a lost reply is reconciled by a read without repeating the write", async () => {
  await service.getFilteredOrdersPage("processing");
  respond = (request, response) => {
    if (request.method === "POST") request.socket.destroy();
    else json(response, request.url.endsWith('/orders/1') ? order(1) : []);
  };
  await assert.rejects(service.updateOrderStatus("1", "s3-packed"));
  assert.equal((await service.getFilteredOrdersPage("processing")).orders.length, 0);
  assert.equal(requests.filter(({ method }) => method === "POST").length, 1);
});

test("an overlapping refresh replaces the pending request and ignores its late response", async () => {
  await mountOrders("processing");
  let finishOld;
  respond = (_request, response) => { finishOld = () => json(response, [order(1)]); };
  let pending;
  await act(async () => { pending = latest.refetch(true); });
  await settle(() => Boolean(finishOld));
  respond = (_request, response) => json(response, []);
  await act(async () => { await latest.refetch(true); });
  finishOld();
  await pending;
  assert.equal(latest.orders.length, 0);
  assert.equal(latest.error, null);
  assert.equal(latest.isRefetching, false);
});

test("changing filters cancels an old request and accepts only the new filter", async () => {
  await mountOrders("processing");
  let finishOld;
  respond = (_request, response) => { finishOld = () => json(response, [order(1)]); };
  let pending;
  await act(async () => { pending = latest.refetch(true); });
  await settle(() => Boolean(finishOld));
  respond = (_request, response) => json(response, [order(2, "s3-packed")]);
  await act(async () => renderer.update(React.createElement(Orders, { status: "s3-packed" })));
  await settle(() => !latest.isLoading);
  finishOld();
  await pending;
  assert.deepEqual(latest.orders.map(({ id }) => id), [2]);
  assert.equal(latest.orderPage.status, "s3-packed");
});

test("another tab's saved filter cannot switch this tab's active filter", async () => {
  await mountOrders("processing");
  storage.set("selectedOrderStatus", '"completed"');
  await act(async () => { await latest.refetch(true); });
  assert.equal(latest.orderPage.status, "processing");
  assert.match(requests.at(-1).url, /status=processing/);
});

test("store changes clear old orders and discard a previous store's pending response", async () => {
  await mountOrders("processing");
  let finishOld;
  respond = (_request, response) => { finishOld = () => json(response, [order(1)]); };
  let pending;
  await act(async () => { pending = latest.refetch(true); });
  await settle(() => Boolean(finishOld));
  fixture.settings = { ...fixture.settings, storeUrl: "another-store.invalid" };
  respond = (_request, response) => json(response, [order(99)]);
  await act(async () => renderer.update(React.createElement(Orders, { status: "processing" })));
  await settle(() => !latest.isLoading);
  finishOld();
  await pending;
  assert.deepEqual(latest.orders.map(({ id }) => id), [99]);
  assert.equal(latest.error, null);
});

test("Shopify stores sharing one API keep separate order caches", async () => {
  fixture.config.platform = "shopify";
  fixture.settings = { ...fixture.settings, authType: "shopify", myShopifyUrl: "shop-a.myshopify.com" };
  storage.set("wc_settings", JSON.stringify(fixture.settings));
  respond = (_request, response) => json(response, { orders: [{...order(1), financial_status: 'paid'}], total: 1 });
  const first = await service.getFilteredOrdersPage("pending");
  fixture.settings = { ...fixture.settings, myShopifyUrl: "shop-b.myshopify.com" };
  storage.set("wc_settings", JSON.stringify(fixture.settings));
  respond = (_request, response) => json(response, { orders: [], total: 0 });
  const second = await service.getFilteredOrdersPage("pending");
  assert.equal(first.orders.length, 1);
  assert.equal(second.orders.length, 0);
  assert.equal(requests.length, 2);
});

test("a stalled request times out, releases the loading state and permits recovery", async () => {
  await mountOrders();
  const originalTimeout = globalThis.setTimeout;
  let expire;
  globalThis.setTimeout = (callback, delay, ...args) => {
    if (delay === 20_000) {
      expire = callback;
      return originalTimeout(() => {}, 60_000);
    }
    return originalTimeout(callback, delay, ...args);
  };
  try {
    let stalled = false;
    respond = () => { stalled = true; };
    let pending;
    await act(async () => { pending = latest.refetch(true); });
    await settle(() => stalled);
    await act(async () => { expire(); await pending; });
    assert.equal(latest.error?.name, "TimeoutError");
    assert.equal(latest.isRefetching, false);
    assert.equal(latest.orders.length, 1);
    respond = (_request, response) => json(response, []);
    await act(async () => { await latest.refetch(true); });
    assert.equal(latest.error, null);
    assert.equal(latest.orders.length, 0);
  } finally {
    globalThis.setTimeout = originalTimeout;
  }
});

const mountDashboard = async () => {
  await act(async () => { renderer = create(React.createElement(OrdersDashboard)); });
  await settle(() => renderer.root.findByType("OrdersList").props.orders.length === 1);
};
const listedIds = () => renderer.root.findByType("OrdersList").props.orders.map(({ id }) => id);
const refreshDashboard = () => renderer.root.findAllByType("button")
  .find(({ props }) => props.children === "רענון ההזמנות").props.onClick();

test("the dashboard recovers on reconnect and keeps the warning until the read succeeds", async () => {
  await mountDashboard();
  respond = (_request, response) => json(response, { message: "unavailable" }, 503);
  await act(async () => refreshDashboard());
  await settle(() => renderer.root.findAllByProps({ role: "alert" }).length === 1);
  assert.deepEqual(listedIds(), [1]);
  let finish;
  respond = (_request, response) => { finish = () => json(response, []); };
  await act(async () => window.dispatchEvent(new Event("online")));
  await settle(() => Boolean(finish));
  assert.equal(renderer.root.findAllByProps({ role: "alert" }).length, 1);
  finish();
  await settle(() => listedIds().length === 0);
  assert.equal(renderer.root.findAllByProps({ role: "alert" }).length, 0);
});

test("periodic refresh removes orders changed by another worker", async () => {
  await mountDashboard();
  assert.equal(intervals.size, 1);
  respond = (_request, response) => json(response, []);
  await act(async () => { for (const tick of intervals) tick(); });
  await settle(() => listedIds().length === 0);
  assert.equal(renderer.root.findByType("ProcessingOrdersCounter").props.loadedCount, 0);
});

const pickupState = (queue) => ({ v: 1, on: false, day: "2026-12-25", now: "2026-12-25T10:00:00+02:00", delivery_day: false,
  promise_hour: 11, remind_from: "11:30", ceiling_hour: 14, carriers: {}, ...(queue ? { queue } : {}) });
const orderReads = () => requests.filter((request) => request.url.includes("/orders?")).length;
const markReads = () => requests.filter((request) => request.url.endsWith("/s3/pickup")).length;
const tickAfter = async (ms, clock) => {
  clock.offset += ms;
  await act(async () => { for (const tick of intervals) tick(); await new Promise((resolve) => setTimeout(resolve, 60)); });
};
const withClock = async (hour, run) => {
  const RealDate = Date;
  const base = new RealDate(2026, 11, 25, hour, 0, 0).getTime();
  const start = RealDate.now();
  const clock = { offset: 0 };
  const now = () => base + clock.offset + (RealDate.now() - start);
  globalThis.Date = class extends RealDate { constructor(...args) { super(...(args.length ? args : [now()])); } static now() { return now(); } };
  try { await run(clock); } finally { globalThis.Date = RealDate; }
};

test("the queue is read again only when the site's mark for it changed", async () => withClock(10, async (clock) => {
  let mark = "1-111";
  respond = (request, response) => json(response, request.url.endsWith("/s3/pickup") ? pickupState({ processing: mark, "on-hold": "9-9" }) : [order(1)]);
  await mountDashboard();
  await tickAfter(30_000, clock);
  const before = orderReads();
  await tickAfter(30_000, clock);
  await tickAfter(30_000, clock);
  assert.equal(orderReads(), before, "an unchanged queue is not read again");
  assert.equal(markReads(), 3);
  mark = "2-222";
  respond = (request, response) => json(response, request.url.endsWith("/s3/pickup") ? pickupState({ processing: mark }) : [order(1), order(2)]);
  await tickAfter(30_000, clock);
  assert.ok(orderReads() > before, "a changed queue is read");
  await tickAfter(30_000, clock);
  const settled = orderReads();
  await tickAfter(5 * 60_000, clock);
  assert.ok(orderReads() > settled, "the whole queue is still read every five minutes");
}));

test("a shop whose site gives no mark keeps the full read, and a missing route is asked once", async () => withClock(10, async (clock) => {
  respond = (request, response) => request.url.endsWith("/s3/pickup") ? json(response, { code: "rest_no_route" }, 404) : json(response, [order(1)]);
  await mountDashboard();
  await tickAfter(30_000, clock);
  const first = orderReads();
  await tickAfter(30_000, clock);
  assert.ok(orderReads() > first);
  assert.equal(markReads(), 1);
}));

test("a screen nobody touched at night checks every five minutes, and a touch wakes it", async () => withClock(2, async (clock) => {
  respond = (request, response) => json(response, request.url.endsWith("/s3/pickup") ? pickupState({ processing: "1-1" }) : [order(1)]);
  await mountDashboard();
  await act(async () => window.dispatchEvent(new Event("pointerdown")));
  await tickAfter(30_000, clock);
  assert.equal(markReads(), 1);
  await tickAfter(31 * 60_000, clock);
  const rested = markReads();
  for (let i = 0; i < 8; i++) await tickAfter(30_000, clock);
  assert.equal(markReads(), rested, "no checks during the rest");
  await tickAfter(70_000, clock);
  assert.equal(markReads(), rested + 1);
  await act(async () => { clock.offset += 60_000; window.dispatchEvent(new Event("pointerdown")); await new Promise((resolve) => setTimeout(resolve, 60)); });
  assert.equal(markReads(), rested + 2);
}));

test("background updates pause while an order is open and returning to the list refreshes", async () => {
  await mountDashboard();
  await act(async () => renderer.root.findByType("OrdersList").props.onSelectOrder("1"));
  assert.equal(intervals.size, 0);
  const count = requests.length;
  respond = (_request, response) => json(response, []);
  await act(async () => {
    window.dispatchEvent(new Event("online"));
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
  });
  assert.equal(requests.length, count);
  assert.equal(renderer.root.findByType("OrderDetails").props.order.id, 1);
  await act(async () => renderer.root.findByType("OrderDetails").props.onReset());
  await settle(() => listedIds().length === 0);
  assert.equal(intervals.size, 1);
});

test("hidden or offline screens do not poll; returning to a visible screen refreshes", async () => {
  await mountDashboard();
  const count = requests.length;
  document.visibilityState = "hidden";
  await act(async () => { for (const tick of intervals) tick(); });
  document.visibilityState = "visible";
  navigator.onLine = false;
  await act(async () => { for (const tick of intervals) tick(); });
  assert.equal(requests.length, count);
  navigator.onLine = true;
  respond = (_request, response) => json(response, []);
  await act(async () => document.dispatchEvent(new Event("visibilitychange")));
  await settle(() => listedIds().length === 0);
});

test("opening an order cancels an already pending background refresh", async () => {
  await mountDashboard();
  let finish;
  respond = (_request, response) => { finish = () => json(response, []); };
  await act(async () => { for (const tick of intervals) tick(); });
  await settle(() => Boolean(finish));
  await act(async () => renderer.root.findByType("OrdersList").props.onSelectOrder("1"));
  await act(async () => { finish(); await new Promise((resolve) => setTimeout(resolve, 30)); });
  assert.equal(renderer.root.findByType("OrderDetails").props.order.id, 1);
});

test("refreshing the list cannot unmount an open order that no longer matches the filter", async () => {
  await mountDashboard();
  await act(async () => renderer.root.findByType("OrdersList").props.onSelectOrder("1"));
  const originalOrder = renderer.root.findByType("OrderDetails").props.order;
  respond = (_request, response) => json(response, []);
  await act(async () => refreshDashboard());
  await settle(() => listedIds().length === 0);
  assert.equal(renderer.root.findByType("OrderDetails").props.order, originalOrder);
  assert.equal(intervals.size, 0);
  await act(async () => renderer.root.findByType("OrderDetails").props.onReset());
  assert.equal(renderer.root.findAllByType("OrderDetails").length, 0);
});

test("switching stores clears the active order instead of carrying its draft to another tenant", async () => {
  await mountDashboard();
  await act(async () => renderer.root.findByType("OrdersList").props.onSelectOrder("1"));
  fixture.settings = { ...fixture.settings, storeUrl: "another-tenant.invalid" };
  respond = (_request, response) => json(response, [order(2)]);
  await act(async () => renderer.update(React.createElement(OrdersDashboard)));
  await settle(() => listedIds().includes(2));
  assert.equal(renderer.root.findAllByType("OrderDetails").length, 0);
});

test("initial connection failure is not displayed as all orders having been handled", async () => {
  respond = (_request, response) => json(response, { message: "unavailable" }, 503);
  await act(async () => { renderer = create(React.createElement(OrdersDashboard)); });
  await settle(() => renderer.root.findAllByProps({ role: "alert" }).length === 1);
  assert.equal(renderer.root.findAllByType("EmptyState").length, 0);
  respond = (_request, response) => json(response, [order(2)]);
  await act(async () => window.dispatchEvent(new Event("online")));
  await settle(() => listedIds().includes(2));
  assert.equal(renderer.root.findAllByProps({ role: "alert" }).length, 0);
});

test("all statuses exclude quote documents, unpaid drafts and frozen orders before mapping", async () => {
  respond = (_request, response) => json(response, [
    order(85765, 'rfq-sent'), order(2, 'pending'), order(3, 'checkout-draft'), order(4, 'on-hold'),
    {...order(5, 'completed'), meta_data:[{key:'_s3rfq',value:'1'}]},
    {...order(6), meta_data:[{key:'_s3rfq_frozen',value:1}]}, order(7),
    {...order(8), status:undefined},
  ]);
  const page = await service.getFilteredOrdersPage(null);
  assert.deepEqual(page.orders.map(({id}) => id), [7]);
  assert.equal(page.total, 1);
});

test("approved B2B picking children and cash-on-delivery orders do not require prepaid funds", async () => {
  respond = (_request, response) => json(response, [
    {...order(1), payment_method:'cod', date_paid:null},
    {...order(2), payment_method:'other', date_paid:null, meta_data:[{key:'_s3rfq',value:1},{key:'_s3rfq_child',value:1},{key:'_s3rfq_parent',value:85765}]},
    order(3, 's3-packed'), order(4, 'acounting'),
  ]);
  assert.deepEqual((await service.getFilteredOrdersPage(null)).orders.map(({id})=>id), [1,2,3,4]);
});

test("filtering a page of proposals continues to actual picking orders on the next page", async () => {
  respond = (request, response) => {
    response.setHeader('X-WP-Total', '16');
    json(response, request.url.includes('page=2') ? [order(16)] : Array.from({length:15}, (_,i)=>order(i+1,'rfq-sent')));
  };
  const page = await service.getFilteredOrdersPage(null);
  assert.deepEqual(page.orders.map(({id})=>id), [16]);
  assert.equal(page.total, 1);
  assert.equal(requests.length, 2);
});

test("a bounded incomplete scan never claims there are no orders to pick", async () => {
  respond = (_request, response) => json(response, Array.from({length:15},(_,i)=>order(i+1,'rfq-sent')));
  await assert.rejects(service.getFilteredOrdersPage(null), /הבדיקה טרם הגיעה/);
  assert.equal(requests.length, 5);
});

test("search rechecks approval instead of returning a previously cached eligible order", async () => {
  respond = (_request, response) => json(response, order(1));
  assert.equal((await service.searchOrderById('1')).id, 1);
  respond = (_request, response) => json(response, order(1, 'rfq-sent'));
  await assert.rejects(service.searchOrderById('1'), error=>error.name==='OrderNotReadyError' && /הצעת מחיר/.test(error.message));
});

test("direct detail access cannot open unpaid orders or paid RFQ parent documents", async () => {
  for (const raw of [order(1,'pending'), {...order(2,'completed'),meta_data:[{key:'_s3rfq',value:'1'}]}]) {
    respond = (_request,response)=>json(response,raw);
    await assert.rejects(service.getOrderById(String(raw.id), true), error=>error.name==='OrderNotReadyError');
  }
});

test("picker status controls cannot approve a proposal or a pending payment order", async () => {
  for (const status of ['rfq-sent','pending']) {
    respond = (_request,response)=>json(response,order(1,status));
    await assert.rejects(service.updateOrderStatus('1','processing'), error=>error.name==='OrderNotReadyError');
  }
  assert.deepEqual(requests.map(({method})=>method), ['GET','GET']);
});

test("a blocked saved filter is migrated and unapproved filters are absent from the picker", async () => {
  storage.set('selectedOrderStatus', '"rfq-sent"');
  fixture.statuses = ['processing','completed','rfq-sent','rfq-order','pending','on-hold'].map(slug=>({slug,name:slug}));
  await mountDashboard();
  const filter = renderer.root.findByType('StatusFilter').props;
  assert.equal(filter.selectedStatus, 'processing');
  assert.deepEqual(filter.statuses.map(({slug})=>slug), ['processing','completed']);
});

test("blocked searches show a persistent explanation and no order data", async () => {
  storage.set('wc_settings', JSON.stringify(fixture.settings));
  function Search() { latest = useOrderSearch(); return null; }
  await act(async () => { renderer = create(React.createElement(Search)); });
  respond = (_request,response)=>json(response,order(85765,'rfq-sent'));
  let result;
  await act(async () => { result = await latest.searchOrder('85765'); });
  assert.equal(result, undefined);
  assert.equal(latest.order, null);
  assert.match(latest.error, /הצעת מחיר/);
  assert.equal(latest.isLoading, false);
  respond = (_request,response)=>json(response,order(1));
  await act(async () => { await latest.searchOrder('1'); });
  assert.equal(latest.error, null);
  assert.equal(latest.order.id, 1);
});

test("Shopify payment approval is checked before pending is mapped to the picking UI", async () => {
  fixture.config.platform = 'shopify';
  respond = (_request,response)=>json(response,{orders:[
    {...order(1),financial_status:'pending'},
    {...order(2),financial_status:'paid'},
    {...order(3),financial_status:'pending',confirmed:true,payment_terms:{payment_terms_type:'net',due_in_days:30}},
    {...order(4),financial_status:'paid',cancelled_at:'2026-09-28'},
  ]});
  const page = await service.getFilteredOrdersPage('pending');
  assert.deepEqual(page.orders.map(({id})=>id), [2,3]);
  assert.equal(page.orders[0].status, 'pending');
});

const additionOrder = () => ({...order(42,'s3-addition'), payment_method:'s3_addition_icredit', s3_addition:{
  v:1,parent_id:41,parent_number:'1041',state:'awaiting_picker',amount_minor:1000,decimals:2,currency:'ILS',
  can_decide:true,no_separate_shipping:true,cancellation_policy:'manual',
}});
test('addition search opens dedicated view without granting ordinary picking permission through cache',async()=>{
  respond=(_request,response)=>json(response,additionOrder());
  const found=await service.searchOrderById('42');
  assert.equal(found.s3_addition.parent_id,41);
  await assert.rejects(service.getOrderById('42'),/תוספת/);
  await assert.rejects(service.updateOrderStatus('42','completed'),/תוספת/);
  await assert.rejects(service.markOrderShipmentCreated('42'),/תוספת/);
  assert.ok(requests.every(r=>r.method==='GET'));
});
test('additions are excluded from ordinary and aggregate queues and retained in their dedicated queue',async()=>{
  respond=(_request,response)=>json(response,[additionOrder()]);
  assert.equal((await service.getFilteredOrdersPage('processing')).orders.length,0);
  assert.equal((await service.getFilteredOrdersPage(null)).orders.length,0);
  const page=await service.getFilteredOrdersPage('s3-addition');
  assert.equal(page.orders.length,1);assert.equal(page.orders[0].s3_addition.parent_id,41);
});
test('invalid addition contract cannot enter ordinary view or dedicated queue',async()=>{
  const bad={...additionOrder(),s3_addition:{v:1}};
  respond=(_request,response)=>json(response,bad);
  await assert.rejects(service.searchOrderById('42'),/תוספת/);
  respond=(_request,response)=>json(response,[bad]);
  assert.equal((await service.getFilteredOrdersPage('s3-addition')).orders.length,0);
});

test('opening the parent fetches its current record and selects it in the dashboard',async()=>{
  await mountDashboard();
  await act(async()=>renderer.root.findByType('OrderSearch').props.onSearch(additionOrder()));
  respond=(_request,response)=>json(response,order(41));
  await act(async()=>renderer.root.findByType('OrderDetails').props.onOpenParent());
  assert.equal(renderer.root.findByType('OrderDetails').props.order.id,41);
  assert.ok(requests.some(request=>request.url.endsWith('/orders/41') && request.method==='GET'));
});

test('a late parent read cannot select an order after changing stores',async()=>{
  await mountDashboard();
  await act(async()=>renderer.root.findByType('OrderSearch').props.onSearch(additionOrder()));
  let parentResponse, opening;
  respond=(_request,response)=>{parentResponse=response;};
  await act(async()=>{opening=renderer.root.findByType('OrderDetails').props.onOpenParent();});
  await settle(()=>!!parentResponse);
  fixture.settings={...fixture.settings,storeUrl:'other-store.invalid'};
  respond=(_request,response)=>json(response,[order(5)]);
  await act(async()=>renderer.update(React.createElement(OrdersDashboard)));
  await settle(()=>listedIds().includes(5));
  await act(async()=>{json(parentResponse,order(41));await opening;});
  assert.equal(renderer.root.findAllByType('OrderDetails').length,0);
});

test("an order whose items the customer changed is shown again and not closed on the first press", async () => {
  const raw = (quantity, status = "processing") => ({ ...order(1, status), line_items: [{ id: 5, product_id: 70, quantity }] });
  respond = (_request, response) => json(response, raw(1));
  const opened = await service.getOrderById("1", true);
  let shown = opened, closed = 0;
  function Closing() {
    latest = useOrderCompletion({ order: shown, onSuccess: () => { closed++; }, onChanged: (fresh) => { shown = fresh; } });
    return null;
  }
  await act(async () => { renderer = create(React.createElement(Closing)); });
  requests = [];
  respond = (request, response) => json(response, raw(2, request.method === "GET" ? "processing" : "completed"));
  await act(async () => { await latest.completeOrder(); });
  assert.deepEqual(requests.map(({ method }) => method), ["GET"], "nothing is written for the old items");
  assert.equal(closed, 0);
  assert.equal(shown.line_items[0].quantity, 2);
  await act(async () => { renderer.update(React.createElement(Closing)); });
  await act(async () => { await latest.completeOrder(); });
  assert.deepEqual(requests.map(({ method }) => method), ["GET", "GET", "POST"]);
  assert.equal(closed, 1);
});

test("the list and the single order give the same parcel, and a Shopify store is not compared", async () => {
  const { parcelMark } = await vite.ssrLoadModule("/src/services/orders/changedOrder.ts");
  const raw = { ...order(1), customer_note: "Note", billing: { first_name: "A", phone: "050" },
    shipping: { address_1: "Street 1", city: "City" }, shipping_lines: [{ method_id: "flat_rate", instance_id: "27", method_title: "Home" }],
    line_items: [{ id: 5, product_id: 70, variation_id: 0, quantity: 1 }] };
  respond = (_request, response) => json(response, [raw]);
  const [listed] = (await service.getFilteredOrdersPage("processing")).orders;
  respond = (_request, response) => json(response, raw);
  assert.equal(parcelMark(listed), parcelMark(await service.getOrderById("1", true)));
  fixture.config.platform = "shopify";
  respond = (_request, response) => json(response, { id: 1, financial_status: "paid", line_items: [], shipping_address: { city: "New" } });
  const updated = await service.updateOrderStatus("1", "completed", undefined, undefined, undefined, listed);
  assert.equal(updated.id, 1);
});
