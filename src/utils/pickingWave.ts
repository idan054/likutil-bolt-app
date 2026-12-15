import type { LineItem, OrderSummary } from "../types/order";
import { orderItemsForPicking, type PickingLocation, type PickingRoute } from "./pickingRoute";
import { planWarehouseWalk } from "./warehouseWalk";
import { getOrderDeliveryBadgeType } from "./shippingMethod";
import { siteDeliveryType } from "./siteCarrier";
import { getOrderItemAddons } from "./orderItemAddons";

/** One compartment of the picking cart, by its printed number and how many kilograms it holds. */
export interface CartCell {
  number: number;
  capacityKg: number;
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
  stops: WaveStop[];
  /** Orders heavier than the largest compartment: they are picked one by one from the order screen. */
  oversize: { order: OrderSummary; loadKg: number }[];
  /** Orders still waiting after this wave (not counting the oversize ones). */
  waiting: number;
}

// A filament spool weighs one kilogram; spare parts and accessories are small enough to ignore.
const isFilament = (name: string) => /פילמנט|filament/i.test(name);

export const itemLoadKg = (item: Pick<LineItem, "name" | "quantity">) =>
  isFilament(item.name ?? "") ? Math.max(0, Number(item.quantity) || 0) : 0;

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

/** Each order gets its own compartment: the heaviest order the largest one. Undefined when they do not fit. */
export const assignCells = (orders: readonly { order: OrderSummary; loadKg: number }[], cells: readonly CartCell[]) => {
  if (orders.length > cells.length) return undefined;
  const bySize = [...cells].sort((a, b) => b.capacityKg - a.capacityKg || a.number - b.number);
  const byLoad = [...orders].sort((a, b) => b.loadKg - a.loadKg);
  const result: WaveCell[] = [];
  for (const [index, entry] of byLoad.entries()) {
    if (entry.loadKg > bySize[index].capacityKg) return undefined;
    result.push({ cell: bySize[index], order: entry.order, loadKg: entry.loadKg });
  }
  return result.sort((a, b) => a.cell.number - b.cell.number);
};

const walkStops = (orders: readonly OrderSummary[], route: PickingRoute): WaveStop[] => {
  const totals = new Map<string, { item: LineItem; quantity: number; addonOf?: string }>();
  for (const order of orders) {
    for (const { key, item, addonOf } of pickLines(order)) {
      const entry = totals.get(key);
      if (entry) entry.quantity += Number(item.quantity) || 0;
      else totals.set(key, { item, quantity: Number(item.quantity) || 0, addonOf });
    }
  }
  const aggregated = [...totals.entries()].map(([key, { item, quantity, addonOf }]) => ({ ...item, id: item.id, quantity, key, addonOf }));
  return orderItemsForPicking(aggregated, route).map(({ item, location }) => {
    const { key, addonOf } = item as typeof aggregated[number];
    return {
      key,
      sku: item.sku || "",
      name: item.name,
      image: imageOf(item),
      quantity: item.quantity,
      location,
      ...(addonOf ? { addonOf } : {}),
      drops: [],
    };
  });
};

/** How far the picker walks for these orders together (shelf units); orders without shelf codes add nothing. */
const walkDistance = (orders: readonly OrderSummary[], route: PickingRoute) => {
  if (!route.layout) return 0;
  const shelves = new Map<string, { face: string; position: number }>();
  for (const { location } of walkStops(orders, route)) {
    const parts = location ? route.locationPattern.exec(location.primary)?.groups : undefined;
    if (!parts?.face) continue;
    const shelf = { face: parts.face.toUpperCase(), position: Number(parts.position) };
    shelves.set(`${shelf.face}${shelf.position}`, shelf);
  }
  return planWarehouseWalk(route.layout, [...shelves.values()])?.distance ?? 0;
};

/**
 * The next cart: urgent orders first, the oldest first, then the waiting orders whose shelves add the
 * least walking, as many as the cart has compartments and each within its compartment's weight.
 */
export const buildPickingWave = (
  orders: readonly OrderSummary[],
  route: PickingRoute,
  cells: readonly CartCell[],
): PickingWave => {
  const largest = Math.max(0, ...cells.map(cell => cell.capacityKg));
  const loads = orders.map(order => ({ order, loadKg: orderLoadKg(order), fast: isFastOrder(order) }));
  const oversize = loads.filter(entry => entry.loadKg > largest).map(({ order, loadKg }) => ({ order, loadKg }));
  const candidates = loads
    .filter(entry => entry.loadKg <= largest)
    .sort((a, b) => Number(b.fast) - Number(a.fast) || a.order.date_created.localeCompare(b.order.date_created));

  const chosen: typeof candidates = [];
  if (candidates.length) chosen.push(candidates.shift()!);
  while (chosen.length < cells.length && candidates.length) {
    const fits = candidates.filter(entry => assignCells([...chosen, entry], cells));
    if (!fits.length) break;
    const pool = fits.some(entry => entry.fast) ? fits.filter(entry => entry.fast) : fits;
    const chosenOrders = chosen.map(entry => entry.order);
    let best = pool[0];
    let bestDistance = Infinity;
    for (const entry of pool) {
      const distance = walkDistance([...chosenOrders, entry.order], route);
      if (distance < bestDistance - 1e-8) { best = entry; bestDistance = distance; }
    }
    chosen.push(best);
    candidates.splice(candidates.indexOf(best), 1);
  }

  const waveCells = assignCells(chosen, cells) ?? [];
  const stops = walkStops(waveCells.map(entry => entry.order), route);
  const byKey = new Map(stops.map(stop => [stop.key, stop]));
  for (const { cell, order } of waveCells) {
    for (const { key, item } of pickLines(order)) {
      const stop = byKey.get(key);
      if (!stop) continue;
      const existing = stop.drops.find(drop => drop.cell === cell.number);
      if (existing) existing.quantity += Number(item.quantity) || 0;
      else stop.drops.push({ cell: cell.number, orderId: order.id, orderNumber: order.order_number ?? order.id, quantity: Number(item.quantity) || 0 });
    }
  }
  for (const stop of stops) stop.drops.sort((a, b) => a.cell - b.cell);

  return { cells: waveCells, stops, oversize, waiting: candidates.length };
};
