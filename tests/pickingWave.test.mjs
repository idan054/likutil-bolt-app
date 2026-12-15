import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createServer } from "vite";

let vite, buildPickingWave, assignCells, orderLoadKg, route;

before(async () => {
  vite = await createServer({ appType: "custom", logLevel: "silent", server: { middlewareMode: true } });
  ({ buildPickingWave, assignCells, orderLoadKg } = await vite.ssrLoadModule("/src/utils/pickingWave.ts"));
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

test("the cart has five compartments: 18, 12, 12, 10, 10", () => {
  assert.deepEqual(route.cart.map(cell => cell.capacityKg), [18, 12, 12, 10, 10]);
});

test("filament spools weigh a kilogram each, spare parts nothing", () => {
  assert.equal(orderLoadKg(order(1, [spool("B101", 3), part("EE207", 5)])), 3);
});

test("the heaviest order gets the largest compartment, and too many kilograms do not fit", () => {
  const a = { order: order(1, []), loadKg: 17 }, b = { order: order(2, []), loadKg: 11 }, c = { order: order(3, []), loadKg: 10 };
  const cells = assignCells([c, a, b], route.cart);
  assert.deepEqual(cells.map(entry => [entry.cell.number, entry.order.id]), [[1, 1], [2, 2], [3, 3]]);
  assert.equal(assignCells([a, { order: order(4, []), loadKg: 13 }, { order: order(5, []), loadKg: 13 }], route.cart), undefined);
});

test("a wave holds at most five orders, tells which compartment gets each unit, and keeps the rest waiting", () => {
  const orders = [1, 2, 3, 4, 5, 6, 7].map(id => order(id, [spool("B101", 1), spool("X202", id % 3 + 1)]));
  const wave = buildPickingWave(orders, route, route.cart);
  assert.equal(wave.cells.length, 5);
  assert.equal(wave.waiting, 2);
  const x202 = wave.stops.find(stop => stop.sku === "X202");
  assert.equal(x202.quantity, x202.drops.reduce((sum, drop) => sum + drop.quantity, 0));
  for (const drop of x202.drops) {
    const cell = wave.cells.find(entry => entry.cell.number === drop.cell);
    assert.equal(cell.order.id, drop.orderId);
  }
});

test("an order heavier than the largest compartment stays out of the cart", () => {
  const wave = buildPickingWave([order(1, [spool("X202", 21)]), order(2, [spool("B101", 2)])], route, route.cart);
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
  const wave = buildPickingWave(orders, route, route.cart);
  // The newest order is fast; the older ones down the Y and H dead ends wait for the next cart.
  assert.deepEqual(wave.cells.map(entry => entry.order.id).sort(), [3, 4, 5, 6, 7]);
  assert.equal(wave.waiting, 2);
});

test("the stops follow the warehouse walk and items without a shelf code come last", () => {
  const wave = buildPickingWave([order(1, [part("EE207"), spool("C103"), spool("B102"), spool("G115")])], route, route.cart);
  assert.equal(wave.stops.at(-1).sku, "EE207");
  assert.equal(wave.stops.at(-1).location, undefined);
  assert.equal(wave.stops.length, 4);
});

test("add-ons bought inside a product's line are their own stops, dropped into that order's compartment", () => {
  const addonField = { Label: "תוספות ושדרוגים", Type: "checkbox", SelectedValues: [
    { Value: "תקע לקיר 5V 2A", UnitPrice: 39, Price: 39, Quantity: 1, Selected: false, Ref: { URL: "plug.jpg" } },
  ] };
  const pen = (quantity) => ({ id: nextId++, product_id: 33897, name: "עט תלת מימד", sku: "PEN", quantity, meta_data: [{ key: "rn_line_items", value: [addonField] }] });
  const wave = buildPickingWave([order(1, [pen(1)]), order(2, [pen(2), spool("B101", 1)])], route, route.cart);
  const plug = wave.stops.find(stop => stop.key === "addon:תקע לקיר 5V 2A");
  assert.ok(plug, "the plug is a stop of the wave");
  assert.equal(plug.quantity, 3);
  assert.equal(plug.addonOf, "עט תלת מימד");
  assert.equal(plug.image, "plug.jpg");
  assert.deepEqual(plug.drops.map(drop => [drop.orderId, drop.quantity]).sort(), [[1, 1], [2, 2]]);
  assert.equal(wave.stops.find(stop => stop.sku === "PEN").quantity, 3);
});
