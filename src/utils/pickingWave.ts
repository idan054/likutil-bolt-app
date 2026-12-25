import type { LineItem, OrderSummary } from "../types/order";
import { orderItemsForPicking, pickingLocationForSku, type PickingLocation, type PickingRoute } from "./pickingRoute";
import { warehouseWalkDistance, type NeededShelf } from "./warehouseWalk";
import { getOrderDeliveryBadgeType } from "./shippingMethod";
import { siteDeliveryType } from "./siteCarrier";
import { getOrderItemAddons } from "./orderItemAddons";

/** One compartment of the picking cart, by its printed number and how many kilograms it holds. */
export interface CartCell {
  number: number;
  capacityKg: number;
  /** A small basket: it takes only an order of up to this many spools and small parts. */
  maxItems?: number;
}

interface CartOrder {
  order: OrderSummary;
  loadKg: number;
  /** How many items the order has when all of them are small; undefined when one of them needs more room. */
  smallItems?: number;
}

export interface WaveCell {
  cell: CartCell;
  order: OrderSummary;
  loadKg: number;
}

export interface WaveDrop {
  cell: number;
  orderId: number;
  orderNumber: number;
  quantity: number;
}

export interface WaveStop {
  key: string;
  sku: string;
  name: string;
  image: string;
  quantity: number;
  location?: PickingLocation;
  /** An add-on bought inside this product's line: it has no shelf code, the picker finds it by name and picture. */
  addonOf?: string;
  drops: WaveDrop[];
}

export interface PickingWave {
  cells: WaveCell[];
  /** Orders heavier than the largest compartment: they are picked one by one from the order screen. */
  oversize: { order: OrderSummary; loadKg: number }[];
  /** Orders still waiting after this wave (not counting the oversize ones). */
  waiting: number;
}

// A filament spool weighs one kilogram; spare parts and accessories are small enough to ignore.
const spoolsPerUnit = (name: string) =>
  Number(/חבילת (\d+) גלילים/.exec(name)?.[1] ?? (/פילמנט|filament/i.test(name) ? 1 : 0));

export const itemLoadKg = (item: Pick<LineItem, "name" | "quantity">) =>
  spoolsPerUnit(item.name ?? "") * Math.max(0, Number(item.quantity) || 0);

export const orderLoadKg = (order: OrderSummary) =>
  order.line_items.reduce((sum, item) => sum + itemLoadKg(item), 0);

const isFastOrder = (order: OrderSummary) =>
  getOrderDeliveryBadgeType(order.shipping_lines, null, siteDeliveryType(order.s3_carrier)) === "fast";

// Order lists carry the image as { src } or, from some stores, as a plain address.
const imageOf = (item: LineItem) => {
  const image = item.image as unknown;
  return typeof image === "string" ? image : (image as { src?: string } | undefined)?.src || "";
};

const productKey = (item: LineItem) => `${item.product_id}:${item.variation_id ?? 0}`;

/** What to take off the shelves for one order: its lines, and the add-ons the customer bought inside them. */
const pickLines = (order: OrderSummary) =>
  order.line_items.flatMap(item => [
    { key: productKey(item), item, addonOf: undefined as string | undefined },
    ...getOrderItemAddons(item).map(addon => ({
      key: addon.key,
      item: { ...item, name: addon.name, sku: "", quantity: addon.quantity, image: { src: addon.image, alt: addon.name }, meta_data: [] } as LineItem,
      addonOf: item.name as string | undefined,
    })),
  ]);

/** The items of an order made only of spools and small parts; anything else (a printer, a dryer, an unknown code) needs room. */
const smallItems = (order: OrderSummary, route: PickingRoute) => {
  const items = pickLines(order).map(line => line.item);
  return items.every(item => itemLoadKg(item) > 0 || route.smallPartCode?.test(item.sku ?? ""))
    ? items.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0)
    : undefined;
};

const fits = ({ loadKg, smallItems = Infinity }: CartOrder, { capacityKg, maxItems = Infinity }: CartCell) =>
  loadKg <= capacityKg && (maxItems === Infinity || smallItems <= maxItems);

/** Each order gets its own compartment: the heaviest the largest one, and the baskets are left for orders that fit them. */
export const assignCells = (orders: readonly CartOrder[], cells: readonly CartCell[]) => {
  if (orders.length > cells.length) return undefined;
  const bySize = [...cells].sort((a, b) => b.capacityKg - a.capacityKg || a.number - b.number);
  const smallest = bySize[bySize.length - 1];
  const byLoad = [...orders].sort((a, b) => Number(fits(a, smallest)) - Number(fits(b, smallest)) || b.loadKg - a.loadKg);
  const result: WaveCell[] = [];
  for (const [index, entry] of byLoad.entries()) {
    if (!fits(entry, bySize[index])) return undefined;
    result.push({ cell: bySize[index], order: entry.order, loadKg: entry.loadKg });
  }
  return result.sort((a, b) => a.cell.number - b.cell.number);
};

/** The shelves of one cart in walking order, and how much of each product goes into which compartment. */
export const waveStops = (cells: readonly { cell: Pick<CartCell, "number">; order: OrderSummary }[], route: PickingRoute): WaveStop[] => {
  const products = new Map<string, { item: LineItem; addonOf?: string; drops: WaveDrop[] }>();
  for (const { cell, order } of cells) {
    for (const { key, item, addonOf } of pickLines(order)) {
      let product = products.get(key);
      if (!product) products.set(key, product = { item, addonOf, drops: [] });
      const quantity = Number(item.quantity) || 0;
      const drop = product.drops.find(entry => entry.cell === cell.number);
      if (drop) drop.quantity += quantity;
      else product.drops.push({ cell: cell.number, orderId: order.id, orderNumber: order.order_number ?? order.id, quantity });
    }
  }

  const lines = [...products].map(([key, { item, addonOf, drops }]) => ({
    ...item, key, addonOf, drops, quantity: drops.reduce((sum, drop) => sum + drop.quantity, 0),
  }));
  const stops = orderItemsForPicking(lines, route).map(({ item, location }) => {
    const { key, addonOf, drops } = item as typeof lines[number];
    return {
      key,
      sku: item.sku || "",
      name: item.name,
      image: imageOf(item),
      quantity: item.quantity,
      location,
      ...(addonOf ? { addonOf } : {}),
      drops: drops.sort((a, b) => a.cell - b.cell),
    };
  });

  // Codes outside the mapped rows (the small racks: EE501, EE508...) come last, one rack after the other.
  const mapped = stops.filter(stop => stop.location);
  const unmapped = stops.filter(stop => !stop.location);
  const byCode = (stop: WaveStop) => stop.sku || "\uffff";
  return [...mapped, ...unmapped.sort((a, b) => byCode(a).localeCompare(byCode(b), "en", { numeric: true }))];
};

const orderShelves = (order: OrderSummary, route: PickingRoute): NeededShelf[] =>
  order.line_items.flatMap(item => pickingLocationForSku(item.sku, route)?.primary ?? []);

/**
 * The next cart, up to `size` orders: the most urgent and oldest order always goes, then the waiting orders
 * whose shelves make the shortest walk together with it, each within a compartment's weight.
 */
export const buildPickingWave = (
  orders: readonly OrderSummary[],
  route: PickingRoute & { cart: readonly CartCell[] },
  size: number = route.cart.length,
): PickingWave => {
  const largest = Math.max(0, ...route.cart.map(cell => cell.capacityKg));
  const loads = orders.map(order => ({ order, loadKg: orderLoadKg(order) }));
  const oversize = loads.filter(entry => entry.loadKg > largest);
  const waiting = loads
    .filter(entry => entry.loadKg <= largest)
    .map(entry => ({ ...entry, smallItems: smallItems(entry.order, route), fast: isFastOrder(entry.order), shelves: orderShelves(entry.order, route) }))
    .sort((a, b) => Number(b.fast) - Number(a.fast) || a.order.date_created.localeCompare(b.order.date_created));

  type Candidate = typeof waiting[number];
  const { layout } = route;
  const walk = (entries: readonly Candidate[]) =>
    (layout && warehouseWalkDistance(layout, entries.flatMap(entry => entry.shelves))) ?? 0;
  /** The order that makes the shortest cart with these ones; on a tie, the one that waited longest. */
  const closest = (cart: readonly Candidate[], pool: readonly Candidate[]) => {
    let best: { entry: Candidate; distance: number } | undefined;
    for (const entry of pool) {
      const together = [...cart, entry];
      if (!assignCells(together, route.cart)) continue;
      const distance = walk(together);
      if (!best || distance < best.distance - 1e-8) best = { entry, distance };
    }
    return best;
  };

  const chosen = waiting.splice(0, 1);
  while (chosen.length < size) {
    const next = closest(chosen, waiting.filter(entry => entry.fast)) ?? closest(chosen, waiting);
    if (!next) break;
    chosen.push(...waiting.splice(waiting.indexOf(next.entry), 1));
  }

  // Adding one order at a time can miss a better group: exchange orders of the same urgency while the walk gets shorter.
  let distance = walk(chosen);
  for (let improved = true; improved;) {
    improved = false;
    for (let index = 1; index < chosen.length; index++) {
      const swap = closest(chosen.filter((_, other) => other !== index), waiting.filter(entry => entry.fast === chosen[index].fast));
      if (!swap || swap.distance >= distance - 1e-8) continue;
      waiting[waiting.indexOf(swap.entry)] = chosen[index];
      chosen[index] = swap.entry;
      distance = swap.distance;
      improved = true;
    }
  }

  return { cells: assignCells(chosen, route.cart) ?? [], oversize, waiting: waiting.length };
};
