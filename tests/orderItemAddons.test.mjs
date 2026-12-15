import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createServer } from "vite";

let vite, getOrderItemOptions, getOrderItemAddons, isProductOptionsSourceKey, getOrderItemMetadataDisplay, aggregateOrderItems;

before(async () => {
  vite = await createServer({ appType: "custom", logLevel: "silent", server: { middlewareMode: true } });
  ({ getOrderItemOptions, getOrderItemAddons, isProductOptionsSourceKey } = await vite.ssrLoadModule("/src/utils/orderItemAddons.ts"));
  ({ getOrderItemMetadataDisplay } = await vite.ssrLoadModule("/src/utils/orderItemMetadata.ts"));
  ({ aggregateOrderItems } = await vite.ssrLoadModule("/src/utils/order/aggregation.ts"));
});
after(async () => { await vite?.close(); });

// The pen line of order 88336 on spider3d.co.il, as WooCommerce returned it (15.12.2026).
const selectedValues = [
  { Label: "תוספות ושדרוגים", RegularPrice: "39", SalePrice: "", PriceType: "fixed_amount", Id: 1, Selected: false, ImageType: "image",
    Ref: { URLId: 71918, URL: "https://www.spider3d.co.il/wp-content/uploads/2021/10/5v_2a_usb-מטען.jpg" },
    UnitPrice: 39, Quantity: 1, Price: 39, Value: "תקע לקיר 5V 2A" },
  { Label: "תוספות ושדרוגים", RegularPrice: "90", SalePrice: "", PriceType: "fixed_amount", Id: 2, Selected: false, ImageType: "image",
    Ref: { URLId: 71892, URL: "https://www.spider3d.co.il/wp-content/uploads/2025/02/10-צבעים-לעט-תלת-מימד-large.jpg" },
    UnitPrice: 90, Quantity: 1, Price: 90, Value: "200 מטר מילוי צבעוני לעט תלת מימד-מחיר מוזל" },
];
const field = { Label: "תוספות ושדרוגים", Id: 1, Type: "checkbox", GlobalId: null, PriceType: "options", Price: 129, SalePrice: 0, Quantity: 1, UnitPrice: 129, SelectedValues: selectedValues, FieldName: "field_1" };
const penMeta = () => [
  { id: 1, key: "צבע-עט", value: "כחול", display_key: "צבע עט", display_value: "כחול" },
  { id: 2, key: "rn_entry", value: { Fields: [field], PreviousCartKey: "", Totals: { ProductPrice: 179, OptionsTotal: 129, OptionsUnitPrice: 129 } } },
  { id: 3, key: "_field_1", value: [["תקע לקיר 5V 2A"], ["200 מטר מילוי צבעוני לעט תלת מימד-מחיר מוזל"]] },
  { id: 4, key: "rn_options", value: { Rows: [{ Columns: [{ Field: { Id: 1, Type: "checkbox", Label: "תוספות ושדרוגים" } }] }] } },
  { id: 5, key: "rn_line_items", value: [field] },
  { id: 6, key: "_reduced_stock", value: "1" },
];
const pen = (quantity = 1) => ({ id: 9001, product_id: 33897, variation_id: 0, name: "עט תלת מימד", sku: "PEN", quantity, image: { src: "pen.jpg" }, meta_data: penMeta() });

test("order 88336: the plug and the 200 m filament are add-ons to pack, not one pen", () => {
  const addons = getOrderItemAddons(pen());
  assert.deepEqual(addons.map(addon => [addon.name, addon.quantity, addon.unitPrice]), [
    ["תקע לקיר 5V 2A", 1, 39],
    ["200 מטר מילוי צבעוני לעט תלת מימד-מחיר מוזל", 1, 90],
  ]);
  assert.match(addons[0].image, /5v_2a_usb/);
  assert.equal(addons[0].key, "addon:תקע לקיר 5V 2A");
});

test("each unit of the product carries its add-ons", () => {
  assert.deepEqual(getOrderItemAddons(pen(2)).map(addon => addon.quantity), [2, 2]);
});

test("rn_entry alone is enough when rn_line_items is missing", () => {
  const item = pen();
  item.meta_data = item.meta_data.filter(meta => meta.key !== "rn_line_items");
  assert.equal(getOrderItemAddons(item).length, 2);
});

test("a product without the options plugin has no add-ons and its meta stays as it was", () => {
  const options = getOrderItemOptions({ quantity: 1, meta_data: [{ key: "צבע", value: "אדום" }] });
  assert.deepEqual(options, { recognized: false, addons: [], choices: [] });
  assert.deepEqual(getOrderItemOptions({ quantity: 1 }), { recognized: false, addons: [], choices: [] });
});

test("a free choice is a detail of the item, not something to pick", () => {
  const free = { Label: "צבע", SelectedValues: [{ Label: "צבע", Value: "ירוק", Price: 0, UnitPrice: 0, Quantity: 1 }] };
  const typed = { Label: "הקדשה", Value: "לנועה" };
  const options = getOrderItemOptions({ quantity: 1, meta_data: [{ key: "rn_line_items", value: [free, typed] }] });
  assert.equal(options.recognized, true);
  assert.deepEqual(options.addons, []);
  assert.deepEqual(options.choices, [{ label: "צבע", value: "ירוק" }, { label: "הקדשה", value: "לנועה" }]);
});

test("the plugin's raw keys are replaced only once they were read", () => {
  assert.equal(isProductOptionsSourceKey("rn_line_items"), true);
  assert.equal(isProductOptionsSourceKey("rn_entry"), true);
  assert.equal(isProductOptionsSourceKey("צבע-עט"), false);
});

test("structured meta never shows as [object Object]: its words show, flagged to check on the site", () => {
  const display = getOrderItemMetadataDisplay("rn_line_items", [field]);
  assert.equal(display.needsCheck, true);
  assert.doesNotMatch(display.value, /object Object/);
  assert.match(display.value, /תוספות ושדרוגים/);
  assert.deepEqual(getOrderItemMetadataDisplay("צבע", "כחול"), { label: "צבע", value: "כחול" });
  assert.equal(getOrderItemMetadataDisplay("_field_1", [["x"]]), null);
});

test("the super order collects add-ons as items, across orders", () => {
  const order = (id) => ({ id, order_number: id, line_items: [pen()] });
  const items = aggregateOrderItems([order(1), order(2)]);
  const plug = items.find(item => item.id === "addon:תקע לקיר 5V 2A");
  assert.equal(plug.quantity, 2);
  assert.deepEqual(plug.orderIds, [1, 2]);
  assert.equal(items.find(item => item.productId === 33897).quantity, 2);
});

// The same pen line once spider3d-option-addon-lines.php (site mu-plugin, 15.12.2026) split it at checkout:
// the paid add-ons are order lines of their own, and the pen keeps no add-on, so nothing is packed twice.
test("after the site split the add-ons are their own lines and the pen carries none", () => {
  const split = pen();
  split.meta_data = [
    { id: 1, key: "צבע-עט", value: "כחול", display_key: "צבע עט", display_value: "כחול" },
    { id: 2, key: "rn_entry", value: { Fields: [], PreviousCartKey: "", Totals: { ProductPrice: 179, OptionsTotal: 129, OptionsUnitPrice: 129 } } },
    { id: 4, key: "rn_options", value: { Rows: [{ Columns: [{ Field: { Id: 1, Type: "checkbox", Label: "תוספות ושדרוגים" } }] }] } },
    { id: 6, key: "_reduced_stock", value: "1" },
    { id: 7, key: "_s3al_id", value: "k3J9q" },
    { id: 8, key: "_s3al_orig", value: JSON.stringify([field]) },
  ];
  const plug = { id: 9002, product_id: 90001, variation_id: 0, name: "תקע לקיר 5V 2A", sku: "SP3D-90001", quantity: 1, meta_data: [{ id: 9, key: "_s3al_parent", value: "k3J9q" }] };
  const fill = { id: 9003, product_id: 71891, variation_id: 0, name: "10 צבעים של PLA  עבור עט תלת מימד", sku: "BACKSHELF", quantity: 2,
    meta_data: [{ id: 10, key: "_s3al_parent", value: "k3J9q" }, { id: 11, key: "תוספת שנבחרה", value: "200 מטר מילוי צבעוני לעט תלת מימד-מחיר מוזל" }] };

  assert.deepEqual(getOrderItemAddons(split), []);
  assert.deepEqual(getOrderItemAddons(fill), []);
  assert.equal(getOrderItemMetadataDisplay("_s3al_orig", JSON.stringify([field])), null);
  assert.deepEqual(getOrderItemMetadataDisplay("תוספת שנבחרה", "200 מטר מילוי צבעוני לעט תלת מימד-מחיר מוזל"),
    { label: "תוספת שנבחרה", value: "200 מטר מילוי צבעוני לעט תלת מימד-מחיר מוזל" });

  const items = aggregateOrderItems([{ id: 88336, order_number: 88336, line_items: [split, plug, fill] }]);
  assert.equal(items.filter(item => String(item.id).startsWith("addon:")).length, 0);
  assert.deepEqual(items.map(item => [item.productId, item.quantity]).sort((a, b) => a[0] - b[0]), [[33897, 1], [71891, 2], [90001, 1]]);
});
