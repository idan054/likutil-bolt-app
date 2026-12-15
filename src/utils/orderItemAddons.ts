/**
 * What the customer picked on the product page with a product-options plugin
 * (RedNao "Advanced Product Options": rn_line_items / rn_entry on the order line).
 *
 * The plugin keeps these choices inside the product's own order line, as structured meta,
 * not as order lines of their own: no SKU, no stock, no shelf. A paid add-on (a wall plug,
 * a pack of filament) is still a thing to put in the box, so it has to reach the picker
 * as an item of its own, or the box goes out with the product alone.
 */

export interface OrderItemAddon {
  /** The same add-on in any order and under any product: addon:<name>. */
  key: string;
  name: string;
  /** The option's heading on the product page. */
  group: string;
  /** Units to put in the box for this order line. */
  quantity: number;
  unitPrice: number;
  image: string;
}

export interface OrderItemChoice {
  label: string;
  value: string;
}

export interface OrderItemOptions {
  /** The options plugin's meta was found and read; its raw keys can be left out of the item's details. */
  recognized: boolean;
  /** Paid extras: things to pick and pack. */
  addons: OrderItemAddon[];
  /** Free choices and typed text: shown with the item, nothing extra to pick. */
  choices: OrderItemChoice[];
}

type MetaEntry = { key?: unknown; value?: unknown };
type Item = { quantity?: unknown; meta_data?: unknown };

const SOURCE_KEYS = new Set(["rn_entry", "rn_options", "rn_line_items"]);

/** The plugin's raw meta, replaced by the add-ons and choices read from it. */
export const isProductOptionsSourceKey = (key: string) => SOURCE_KEYS.has(key.trim());

const metaValue = (meta: unknown, key: string) =>
  Array.isArray(meta)
    ? (meta as MetaEntry[]).find(entry => String(entry?.key ?? "").trim() === key)?.value
    : undefined;

const parsed = (value: unknown): unknown => {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

const text = (value: unknown) => (typeof value === "string" || typeof value === "number" ? String(value).trim() : "");

const amount = (...values: unknown[]) => {
  for (const value of values) {
    const number = Number(value);
    if (value !== "" && value !== null && value !== undefined && Number.isFinite(number)) return number;
  }
  return 0;
};

/** The plugin's fields for this line: rn_line_items first, rn_entry.Fields when that is all there is. */
const optionFields = (meta: unknown): unknown[] | undefined => {
  const lines = parsed(metaValue(meta, "rn_line_items"));
  if (Array.isArray(lines)) return lines;
  const entry = parsed(metaValue(meta, "rn_entry"));
  if (isRecord(entry) && Array.isArray(entry.Fields)) return entry.Fields;
  return undefined;
};

export const getOrderItemOptions = (item: Item): OrderItemOptions => {
  const fields = optionFields(item.meta_data);
  if (!fields) return { recognized: false, addons: [], choices: [] };

  const lineQuantity = Math.max(1, amount(item.quantity) || 1);
  const addons = new Map<string, OrderItemAddon>();
  const choices: OrderItemChoice[] = [];

  for (const field of fields) {
    if (!isRecord(field)) continue;
    const group = text(field.Label);
    // Every entry in SelectedValues was bought: the plugin leaves "Selected": false on them anyway.
    const selected = Array.isArray(field.SelectedValues) ? field.SelectedValues.filter(isRecord) : [];
    if (!selected.length) {
      const typed = text(field.Value);
      if (typed) choices.push({ label: group, value: typed });
      continue;
    }
    for (const value of selected) {
      const name = text(value.Value) || text(value.Label);
      if (!name) continue;
      const unitPrice = amount(value.UnitPrice, value.Price, value.RegularPrice);
      if (unitPrice <= 0) {
        choices.push({ label: group || text(value.Label), value: name });
        continue;
      }
      const key = `addon:${name}`;
      // The option is added to the product's unit price, so each unit of the product carries its add-ons.
      const quantity = Math.max(1, amount(value.Quantity) || 1) * lineQuantity;
      const ref = isRecord(value.Ref) ? value.Ref : {};
      const existing = addons.get(key);
      if (existing) existing.quantity += quantity;
      else addons.set(key, { key, name, group, quantity, unitPrice, image: text(ref.URL) });
    }
  }

  return { recognized: true, addons: [...addons.values()], choices };
};

export const getOrderItemAddons = (item: Item) => getOrderItemOptions(item).addons;
