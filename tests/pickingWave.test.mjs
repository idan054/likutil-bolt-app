import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createServer } from "vite";

let vite, buildPickingWave, waveStops, assignCells, orderLoadKg, warehouseWalkDistance, route;

before(async () => {
  vite = await createServer({ appType: "custom", logLevel: "silent", server: { middlewareMode: true } });
  ({ buildPickingWave, waveStops, assignCells, orderLoadKg } = await vite.ssrLoadModule("/src/utils/pickingWave.ts"));
  ({ warehouseWalkDistance } = await vite.ssrLoadModule("/src/utils/warehouseWalk.ts"));
  ({ getPickingRoute: route } = await vite.ssrLoadModule("/src/config/pickingRoutes.ts"));
  route = route({ authType: "woo", storeUrl: "spider3d.co.il" });
});
after(async () => { await vite?.close(); });

let nextId = 1;
const spool = (sku, quantity = 1) => ({ id: nextId++, product_id: sku.charCodeAt(0) * 1000 + Number(sku.replace(/\D/g, "").slice(0, 3)), name: `פילמנט PLA ${sku} 1kg`, sku, quantity });
const part = (sku, quantity = 1) => ({ id: nextId++, product_id: 900000 + nextId, name: `דיזה ${sku}`, sku, quantity });
const order = (id, items, { fast = false, date = `2026-11-2${id % 10}` } = {}) => ({
  id, order_number: id, status: "processing", date_created: date, billing: { first_name: "", last_name: "", city: "" },
  line_items: items, shipping_lines: [{ method_id: fast ? "express" : "flat_rate", method_title: fast ? "משלוח מהיר" : "משלוח רגיל" }],
  total: "0", customer_id: null,
});

const ids = wave => wave.cells.map(entry => entry.order.id).sort((a, b) => a - b);

test("the cart has five compartments of 18, 12, 12, 10, 10, and two small baskets", () => {
  assert.deepEqual(route.cart.filter(cell => !cell.maxItems).map(cell => cell.capacityKg), [18, 12, 12, 10, 10]);
  assert.deepEqual(route.cart.filter(cell => cell.maxItems).map(cell => cell.number), [6, 7]);
});

test("the baskets take only an order of one or two spools or small parts", () => {
  const big = [1, 2, 3, 4, 5].map(id => order(id, [spool("B101", 3)]));
  const named = (name, sku, quantity = 1) => ({ id: nextId++, product_id: 800000 + nextId, name, sku, quantity });
  const inBasket = items => buildPickingWave([...big, order(6, items)], route, 6).cells.some(entry => entry.cell.number === 6 && entry.order.id === 6);
  assert.ok(inBasket([spool("X202")]), "one spool");
  assert.ok(inBasket([part("EE207")]), "one part");
  assert.ok(inBasket([part("EE207"), part("R502")]), "two parts");
  assert.ok(inBasket([spool("X202"), part("EE510")]), "a spool and a part");
  assert.ok(inBasket([spool("X202", 2)]), "two spools");
  assert.ok(!inBasket([spool("X202", 2), part("EE510")]), "two spools and a part");
  assert.ok(!inBasket([spool("X202", 3)]), "three spools");
  assert.ok(!inBasket([part("EE207", 3)]), "three parts");
  assert.ok(!inBasket([named("חבילת 5 גלילים במבצע!! PLA-CF שחור", "A109.")]), "a five-spool pack");
  assert.ok(!inBasket([named("מדפסת תלת מימד Bambu Lab P2S combo", "")]), "a printer");
  assert.ok(!inBasket([named("eBOX Lite מכשיר לייבוש", "H304- h307")]), "a filament dryer");
});

test("a small order leaves its compartment for a big one, whatever their order in the queue", () => {
  const orders = [order(1, [spool("B101")]), order(2, [part("EE207")]), ...[3, 4, 5, 6, 7].map(id => order(id, [part("EE207", 6)]))];
  const wave = buildPickingWave(orders, route, 7);
  assert.equal(wave.cells.length, 7);
  assert.deepEqual(wave.cells.filter(entry => entry.cell.maxItems).map(entry => entry.order.id).sort(), [1, 2]);
});

test("filament spools weigh a kilogram each, spare parts nothing, a pack its spools", () => {
  assert.equal(orderLoadKg(order(1, [spool("B101", 3), part("EE207", 5)])), 3);
  assert.equal(orderLoadKg(order(2, [{ name: "חבילת 5 גלילים במבצע!! PLA-CF", quantity: 2 }])), 10);
});

test("the heaviest order gets the largest compartment, and too many kilograms do not fit", () => {
  const a = { order: order(1, []), loadKg: 17 }, b = { order: order(2, []), loadKg: 11 }, c = { order: order(3, []), loadKg: 10 };
  const cells = assignCells([c, a, b], route.cart);
  assert.deepEqual(cells.map(entry => [entry.cell.number, entry.order.id]), [[1, 1], [2, 2], [3, 3]]);
  assert.equal(assignCells([a, { order: order(4, []), loadKg: 13 }, { order: order(5, []), loadKg: 13 }], route.cart), undefined);
});

test("a wave holds as many orders as the picker chose, in the largest compartments, and keeps the rest waiting", () => {
  const orders = [1, 2, 3, 4, 5, 6, 7, 8].map(id => order(id, [spool("B101", 1)]));
  for (let size = 1; size <= 7; size++) {
    const wave = buildPickingWave(orders, route, size);
    assert.deepEqual(wave.cells.map(entry => entry.cell.number), [1, 2, 3, 4, 5, 6, 7].slice(0, size));
    assert.equal(wave.waiting, 8 - size);
  }
});

test("orders too heavy for the free compartments wait even when the picker asked for more", () => {
  const orders = [1, 2, 3, 4, 5, 6, 7].map(id => order(id, [spool("B101", 9)]));
  const wave = buildPickingWave(orders, route, 7);
  assert.equal(wave.cells.length, 5);
  assert.equal(wave.waiting, 2);
});

test("every unit of a stop goes to the compartment of the order that bought it", () => {
  const orders = [1, 2, 3, 4, 5].map(id => order(id, [spool("B101", 1), spool("X202", id % 3 + 1)]));
  const wave = buildPickingWave(orders, route, 5);
  const x202 = waveStops(wave.cells, route).find(stop => stop.sku === "X202");
  assert.equal(x202.quantity, x202.drops.reduce((sum, drop) => sum + drop.quantity, 0));
  for (const drop of x202.drops) {
    const cell = wave.cells.find(entry => entry.cell.number === drop.cell);
    assert.equal(cell.order.id, drop.orderId);
  }
});

test("an order heavier than the largest compartment stays out of the cart", () => {
  const wave = buildPickingWave([order(1, [spool("X202", 21)]), order(2, [spool("B101", 2)])], route);
  assert.deepEqual(wave.oversize.map(entry => entry.order.id), [1]);
  assert.deepEqual(wave.cells.map(entry => entry.order.id), [2]);
});

test("fast orders go first, then the orders whose shelves add the least walking", () => {
  const orders = [
    order(1, [spool("Y110")], { date: "2026-11-20" }),
    order(2, [spool("H305")], { date: "2026-11-21" }),
    order(3, [spool("C127")], { fast: true, date: "2026-11-28" }),
    order(4, [spool("C126")], { date: "2026-11-22" }),
    order(5, [spool("C125")], { date: "2026-11-23" }),
    order(6, [spool("C124")], { date: "2026-11-24" }),
    order(7, [spool("C123")], { date: "2026-11-25" }),
  ];
  const wave = buildPickingWave(orders, route, 5);
  // The newest order is fast; the older ones down the Y and H dead ends wait for the next cart.
  assert.deepEqual(ids(wave), [3, 4, 5, 6, 7]);
  assert.equal(wave.waiting, 2);
});

test("the cart is the best group for the walk, not only the best order at each step", () => {
  // Seeded backlogs, each compared with every possible group that includes the oldest order.
  const faces = [["A", 28], ["B", 21], ["C", 20], ["X", 21], ["G", 27], ["H", 8], ["Y", 22]];
  let seed = 11;
  const random = max => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * max); };
  const shelf = () => { const [face, last] = faces[random(faces.length)]; return `${face}1${String(1 + random(last)).padStart(2, "0")}`; };
  const walk = orders => warehouseWalkDistance(route.layout, orders.flatMap(entry => entry.line_items.map(({ sku }) => ({ face: sku[0], position: Number(sku.slice(2)) }))));
  let shortest = 0, chosen = 0;
  for (let round = 0; round < 40; round++) {
    const orders = Array.from({ length: 10 }, (_, index) => order(index + 1, [spool(shelf()), spool(shelf())], { date: `2026-11-${10 + index}` }));
    const [first, ...rest] = orders;
    let best = Infinity;
    for (let a = 0; a < rest.length; a++) for (let b = a + 1; b < rest.length; b++) for (let c = b + 1; c < rest.length; c++) {
      best = Math.min(best, walk([first, rest[a], rest[b], rest[c]]));
    }
    const wave = buildPickingWave(orders, route, 4);
    assert.ok(ids(wave).includes(1), "the oldest order is never left behind");
    shortest += best;
    chosen += walk(wave.cells.map(entry => entry.order));
  }
  assert.ok(chosen <= shortest * 1.02, `walked ${chosen}, the shortest possible is ${shortest}`);
});

test("the stops follow the warehouse walk and items without a shelf code come last", () => {
  const wave = buildPickingWave([order(1, [part("EE207"), spool("C103"), spool("B102"), spool("G115")])], route);
  const stops = waveStops(wave.cells, route);
  assert.equal(stops.at(-1).sku, "EE207");
  assert.equal(stops.at(-1).location, undefined);
  assert.equal(stops.length, 4);
});

test("codes of the small racks are grouped rack by rack, and add-ons without a code come after them", () => {
  const cells = [
    { cell: { number: 1 }, order: order(1, [part("EE510"), part("EE127"), part("")]) },
    { cell: { number: 2 }, order: order(2, [part("EE508"), part("EE103"), spool("C103")]) },
  ];
  assert.deepEqual(waveStops(cells, route).map(stop => stop.sku), ["C103", "EE103", "EE127", "EE508", "EE510", ""]);
});

test("add-ons bought inside a product's line are their own stops, dropped into that order's compartment", () => {
  const addonField = { Label: "תוספות ושדרוגים", Type: "checkbox", SelectedValues: [
    { Value: "תקע לקיר 5V 2A", UnitPrice: 39, Price: 39, Quantity: 1, Selected: false, Ref: { URL: "plug.jpg" } },
  ] };
  const pen = (quantity) => ({ id: nextId++, product_id: 33897, name: "עט תלת מימד", sku: "PEN", quantity, meta_data: [{ key: "rn_line_items", value: [addonField] }] });
  const wave = buildPickingWave([order(1, [pen(1)]), order(2, [pen(2), spool("B101", 1)])], route);
  const stops = waveStops(wave.cells, route);
  const plug = stops.find(stop => stop.key === "addon:תקע לקיר 5V 2A");
  assert.ok(plug, "the plug is a stop of the wave");
  assert.equal(plug.quantity, 3);
  assert.equal(plug.addonOf, "עט תלת מימד");
  assert.equal(plug.image, "plug.jpg");
  assert.deepEqual(plug.drops.map(drop => [drop.orderId, drop.quantity]).sort(), [[1, 1], [2, 2]]);
  assert.equal(stops.find(stop => stop.sku === "PEN").quantity, 3);
});
