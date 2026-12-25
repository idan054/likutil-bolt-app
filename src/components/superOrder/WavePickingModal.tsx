import React, { useEffect, useMemo, useState } from "react";
import { X, Check, ChevronRight, AlertTriangle, ShoppingCart, MapPin, History, Camera } from "lucide-react";
import type { OrderSummary } from "../../types/order";
import type { PickingRoute } from "../../utils/pickingRoute";
import { buildPickingWave, waveStops, type CartCell } from "../../utils/pickingWave";

type Mark = "picked" | "missing";

/** One compartment of a wave: its order, and after the walk, what was missing from the shelves. */
type CellRecord = { cell: number; orderId: number; orderNumber: number; name?: string; missing?: string[] };

/** A wave taken off the cart: which order went into which compartment. */
interface DoneWave {
  at: string;
  cells: CellRecord[];
}

interface SavedWave {
  /** How many orders the picker takes on one walk; kept on this device from wave to wave. */
  size?: number;
  /** The orders on the cart, from the moment the walk started; empty while the picker still chooses. */
  orderIds: number[];
  /** The compartments of the wave on the cart, kept so they survive the orders leaving the waiting list. */
  cells?: CellRecord[];
  index: number;
  started: boolean;
  marks: Record<string, Mark>;
  done: { date: string; ids: number[] };
  /** The previous wave, for packing after the cart came back. */
  last?: DoneWave;
  /** The walk is over and the cart is at the packing table: the wave stays here until "הגל הבא". */
  packing?: boolean;
}

interface WavePickingModalProps {
  orders: OrderSummary[];
  route: PickingRoute & { cart: readonly CartCell[] };
  storageKey: string;
  onClose: () => void;
  /** Opens one order of the cart for packing. */
  onOpenOrder?: (orderId: number) => void;
}

const DEFAULT_SIZE = 5;

const today = () => new Date().toLocaleDateString("en-CA");

const readSaved = (key: string): SavedWave | null => {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null");
    return value && Array.isArray(value.orderIds) ? value : null;
  } catch {
    return null;
  }
};

const writeSaved = (key: string, value: SavedWave) => {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* progress stays in memory */ }
};

const nowTime = () => new Date().toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" });

// Waves saved before compartments were recorded kept their orders in compartment order (1, 2, 3...).
const cellsOf = ({ cells, orderIds }: Pick<SavedWave, "cells" | "orderIds">): CellRecord[] =>
  cells ?? orderIds.map((orderId, index) => ({ cell: index + 1, orderId, orderNumber: orderId }));

const customerName = (order: OrderSummary) =>
  [order.billing?.first_name, order.billing?.last_name].filter(Boolean).join(" ");

interface PackingListProps {
  cells: CellRecord[];
  /** Orders still waiting to be picked or packed; any other order of the cart is packed. */
  waiting: ReadonlySet<number>;
  checkUrl?: string;
  onOpenOrder?: (orderId: number) => void;
}

/** The cart at the packing table: which compartment holds which order, and whether it was packed. */
const PackingList: React.FC<PackingListProps> = ({ cells, waiting, checkUrl, onOpenOrder }) => (
  <div className="space-y-2">
    {cells.map(cell => {
      const packed = !waiting.has(cell.orderId);
      const missing = cell.missing ?? [];
      return (
        <div
          key={cell.cell}
          className={`flex items-center gap-3 rounded-lg border p-3 ${packed ? "border-green-300 bg-green-50" : missing.length ? "border-amber-300 bg-amber-50" : "border-gray-200 bg-white"}`}
        >
          <button
            type="button"
            onClick={() => onOpenOrder?.(cell.orderId)}
            disabled={packed || !onOpenOrder}
            className="flex items-center gap-3 flex-1 min-w-0 text-right disabled:cursor-default"
          >
            <div className={`w-12 h-12 flex-shrink-0 rounded-lg text-white text-2xl font-bold flex items-center justify-center ${packed ? "bg-green-600" : "bg-blue-600"}`}>
              {cell.cell}
            </div>
            <div className="min-w-0">
              <div className="text-lg font-semibold">הזמנה <span dir="ltr">#{cell.orderNumber}</span></div>
              {cell.name && <div className="text-sm text-gray-500 truncate">{cell.name}</div>}
              {packed && <div className="flex items-center gap-1 text-sm font-semibold text-green-700"><Check size={16} />נארז</div>}
              {!packed && missing.length > 0 && (
                <div className="flex items-start gap-1 text-sm font-semibold text-amber-800"><AlertTriangle size={16} className="mt-0.5 flex-shrink-0" />חסר: {missing.join(", ")}</div>
              )}
              {!packed && !missing.length && <div className="text-sm text-gray-500">לא נארז</div>}
            </div>
          </button>
          {checkUrl && !packed && (
            <a
              href={`${checkUrl}${cell.orderId}`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex-shrink-0 flex items-center gap-1.5 px-3 py-2 rounded-lg border border-blue-600 text-blue-700 font-semibold bg-white hover:bg-blue-50"
              title="בקרת ליקוט במצלמה, בטאב חדש"
            >
              <Camera size={18} />בקרה
            </a>
          )}
        </div>
      );
    })}
  </div>
);

export const WavePickingModal: React.FC<WavePickingModalProps> = ({ orders, route, storageKey, onClose, onOpenOrder }) => {
  const [state, setState] = useState<SavedWave>(() => {
    const saved = readSaved(storageKey);
    const done = saved?.done?.date === today() ? saved.done : { date: today(), ids: [] };
    const byId = new Map(orders.map(order => [order.id, order]));
    // A picked cart stays at the packing table until "הגל הבא", even after some of its orders were packed.
    if (saved?.packing && saved.orderIds.length) return { ...saved, done };
    // Resume a wave in progress only while all its orders are still waiting.
    if (saved?.started && saved.orderIds.length && saved.orderIds.every(id => byId.has(id))) return { ...saved, done };
    // A picked wave whose orders moved on (packed, shipped) becomes the previous wave instead of being lost.
    const last = saved?.started && saved.orderIds.length ? { at: nowTime(), cells: cellsOf(saved) } : saved?.last;
    const ids = saved?.started ? [...done.ids, ...saved.orderIds] : done.ids;
    return { size: saved?.size, orderIds: [], index: 0, started: false, marks: {}, done: { date: done.date, ids }, last };
  });

  const maxSize = route.cart.length;
  const size = Math.min(maxSize, Math.max(1, state.size ?? DEFAULT_SIZE));
  const { orderIds, cells } = state;
  const onCart = orderIds.length > 0;

  // The next cart follows the slider and the waiting orders until the walk starts; then its compartments are fixed.
  const wave = useMemo(
    () => onCart ? undefined : buildPickingWave(orders.filter(order => !state.done.ids.includes(order.id)), route, size),
    [onCart, orders, route, size, state.done.ids],
  );
  const stops = useMemo(() => {
    if (wave) return waveStops(wave.cells, route);
    const byId = new Map(orders.map(order => [order.id, order]));
    return waveStops(cellsOf({ cells, orderIds }).flatMap(({ cell, orderId }) => {
      const order = byId.get(orderId);
      return order ? [{ cell: { number: cell }, order }] : [];
    }), route);
  }, [wave, orders, route, cells, orderIds]);

  const start = () => {
    if (!wave) return;
    setState(prev => ({
      ...prev,
      size,
      started: true,
      index: 0,
      orderIds: wave.cells.map(entry => entry.order.id),
      cells: wave.cells.map(({ cell, order }) => ({ cell: cell.number, orderId: order.id, orderNumber: order.order_number ?? order.id, name: customerName(order) })),
    }));
  };

  useEffect(() => { writeSaved(storageKey, state); }, [state, storageKey]);

  const finished = Boolean(state.packing) || (state.started && state.index >= stops.length);
  const stop = stops[Math.min(state.index, stops.length - 1)];

  // What the shelves did not have, per order, kept on the compartment so it outlives the order leaving the list.
  const withMissing = (saved: SavedWave): CellRecord[] =>
    cellsOf(saved).map(cell => ({
      ...cell,
      missing: cell.missing ?? stops
        .filter(s => saved.marks[s.key] === "missing" && s.drops.some(drop => drop.orderId === cell.orderId))
        .map(s => `${s.name} × ${s.drops.find(drop => drop.orderId === cell.orderId)?.quantity ?? ""}`),
    }));

  const mark = (value: Mark) => {
    // Read the stop from the latest progress, so a quick second tap marks the next shelf, not this one again.
    setState(prev => {
      const current = stops[prev.index];
      if (!current) return prev;
      const next = { ...prev, marks: { ...prev.marks, [current.key]: value }, index: prev.index + 1 };
      if (next.index < stops.length) return next;
      return { ...next, packing: true, cells: withMissing({ ...next, cells: cellsOf(next).map(cell => ({ ...cell, missing: undefined })) }) };
    });
  };

  const waiting = useMemo(() => new Set(orders.map(order => order.id)), [orders]);
  const packingCells = finished ? withMissing(state) : [];
  const unpacked = packingCells.filter(cell => waiting.has(cell.orderId)).length;

  const [showLast, setShowLast] = useState(false);

  const nextWave = () => {
    setState(prev => ({
      size: prev.size,
      orderIds: [],
      index: 0,
      started: false,
      marks: {},
      done: { date: today(), ids: [...prev.done.ids, ...prev.orderIds] },
      last: { at: nowTime(), cells: withMissing(prev) },
    }));
  };

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 sm:p-4">
      <div className="bg-white w-full h-full sm:h-auto sm:max-h-[90vh] sm:max-w-xl sm:rounded-lg flex flex-col" dir="rtl">
        <div className="p-4 border-b flex items-center justify-between flex-shrink-0">
          <div className="flex items-center gap-2">
            <ShoppingCart className="text-blue-600" size={22} />
            <h3 className="text-lg font-semibold">{finished && !showLast ? "ליקוט מרוכז · אריזה" : "ליקוט מרוכז"}</h3>
            {state.started && !finished && (
              <span className="text-sm text-gray-500">מדף {state.index + 1} מתוך {stops.length}</span>
            )}
          </div>
          <div className="flex items-center">
            {(
              <button
                onClick={() => setShowLast(value => !value)}
                className={`p-2 rounded-lg ${showLast ? "bg-blue-50 text-blue-700" : "text-gray-500 hover:bg-gray-100"}`}
                aria-label="הגל הקודם"
                title="הגל הקודם"
              >
                <History size={22} />
              </button>
            )}
            <button onClick={onClose} className="text-gray-400 hover:text-gray-600 p-2" aria-label="סגור">
              <X size={24} />
            </button>
          </div>
        </div>

        {state.started && !finished && (
          <div className="h-1.5 bg-gray-200 flex-shrink-0">
            <div className="h-full bg-blue-600 transition-all" style={{ width: `${(state.index / Math.max(1, stops.length)) * 100}%` }} />
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-4">
          {showLast && !state.last && (
            <div className="text-center text-gray-500 py-10">עוד לא נאסף גל במכשיר הזה</div>
          )}
          {showLast && state.last && (
            <div className="space-y-3">
              <p className="text-sm text-gray-600">הגל הקודם · {state.last.at}</p>
              <PackingList cells={state.last.cells} waiting={waiting} checkUrl={route.checkUrl} onOpenOrder={onOpenOrder} />
            </div>
          )}

          {!showLast && wave && !wave.cells.length && (
            <div className="text-center py-10 text-gray-600">
              <p className="text-lg font-medium">אין הזמנות לליקוט מרוכז</p>
              {wave.oversize.length > 0 && (
                <p className="mt-2 text-sm">נשארו רק הזמנות גדולות מהעגלה. לקט אותן מתוך מסך ההזמנה.</p>
              )}
            </div>
          )}

          {!showLast && wave && wave.cells.length > 0 && (
            <div className="space-y-3">
              <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 pt-3 pb-2">
                <label htmlFor="wave-size" className="flex items-center justify-between text-lg font-semibold">
                  כמה הזמנות ללקט יחד
                  <span className="text-3xl font-bold text-blue-700">{size}</span>
                </label>
                <input
                  id="wave-size"
                  type="range"
                  min={1}
                  max={maxSize}
                  step={1}
                  value={size}
                  onChange={event => setState(prev => ({ ...prev, size: Number(event.target.value) }))}
                  className="w-full h-10 accent-blue-600 cursor-pointer"
                />
                <div className="flex justify-between px-1 text-sm text-gray-600" aria-hidden="true">
                  {Array.from({ length: maxSize }, (_, index) => <span key={index} className="w-3 text-center">{index + 1}</span>)}
                </div>
              </div>
              {wave.cells.length < size && (
                <p className="text-sm text-amber-800">
                  בעגלה {wave.cells.length} מתוך {size}: {wave.waiting > 0 ? "שאר ההזמנות גדולות מהתאים הפנויים" : "אין עוד הזמנות ממתינות"}
                </p>
              )}
              <p className="text-gray-700">סמן את התאים בעגלה לפני שיוצאים:</p>
              {wave.cells.map(({ cell, order, loadKg }) => (
                <div key={cell.number} className="flex items-center gap-4 rounded-lg border border-gray-200 p-3">
                  <div className="w-12 h-12 rounded-lg bg-blue-600 text-white text-2xl font-bold flex items-center justify-center">
                    {cell.number}
                  </div>
                  <div className="flex-1">
                    <div className="text-lg font-semibold">הזמנה #{order.order_number ?? order.id}</div>
                    <div className="text-sm text-gray-500">{customerName(order)}</div>
                  </div>
                  <div className="text-sm text-gray-500 text-left">{cell.maxItems ? "סלסלה קטנה" : `${loadKg} מתוך ${cell.capacityKg} גלילים`}</div>
                </div>
              ))}
              <p className="text-sm text-gray-500">
                {stops.length} מדפים בגל הזה
                {wave.waiting > 0 && ` · ${wave.waiting} הזמנות ממתינות לגל הבא`}
              </p>
              {wave.oversize.length > 0 && (
                <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3">
                  גדולות מהתא הגדול ביותר, ללקט מתוך מסך ההזמנה:{" "}
                  {wave.oversize.map(({ order, loadKg }) => `#${order.order_number ?? order.id} (${loadKg} גלילים)`).join(", ")}
                </p>
              )}
            </div>
          )}

          {!showLast && state.started && !finished && stop && (
            <div className="flex flex-col items-center text-center gap-4">
              <div className="flex items-center gap-2 text-5xl font-bold tracking-wide text-gray-900" dir="ltr">
                <MapPin className="text-blue-600" size={36} />
                {stop.location?.primary ?? (stop.addonOf ? "תוספת" : stop.sku || "—")}
              </div>
              {stop.addonOf && (
                <div className="text-base font-semibold text-amber-800 bg-amber-50 border border-amber-300 rounded-lg px-3 py-1" dir="rtl">
                  תוספת לצרף לחבילה · נבחרה עם {stop.addonOf}
                </div>
              )}
              {!stop.location && !stop.addonOf && <div className="text-sm text-amber-700">אין מיקום מדף למק״ט הזה</div>}
              {stop.location && (stop.location.alternatives.length > 0 || stop.location.overflow.length > 0) && (
                <div className="text-sm text-gray-500" dir="rtl">
                  גם ב: {[...stop.location.alternatives, ...stop.location.overflow].join(", ")}
                </div>
              )}
              {stop.image
                ? <img src={stop.image} alt={stop.name} className="w-36 h-36 object-cover rounded-lg border border-gray-200" />
                : <div className="w-36 h-36 bg-gray-100 rounded-lg" />}
              <div className="text-lg font-medium leading-snug">{stop.name}</div>
              <div className="text-3xl font-bold">לקחת {stop.quantity}</div>
              <div className="w-full grid gap-2">
                {stop.drops.map(drop => (
                  <div key={drop.cell} className="flex items-center justify-between rounded-lg bg-blue-50 border border-blue-200 px-4 py-3">
                    <span className="flex items-baseline gap-2">
                      <span className="text-2xl font-bold text-blue-700">תא {drop.cell}</span>
                      <span className="text-sm text-blue-600" dir="ltr">#{drop.orderNumber}</span>
                    </span>
                    <span className="text-2xl font-bold">{drop.quantity}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {!showLast && finished && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-lg font-semibold">הגל נאסף. לאריזה:</p>
                <span className="text-sm text-gray-600">{packingCells.length - unpacked} מתוך {packingCells.length} נארזו</span>
              </div>
              <div className="h-1.5 bg-gray-200 rounded-full overflow-hidden">
                <div className="h-full bg-green-600 transition-all" style={{ width: `${((packingCells.length - unpacked) / Math.max(1, packingCells.length)) * 100}%` }} />
              </div>
              <PackingList cells={packingCells} waiting={waiting} checkUrl={route.checkUrl} onOpenOrder={onOpenOrder} />
            </div>
          )}
        </div>

        <div className="p-4 border-t bg-gray-50 flex gap-3 flex-shrink-0 sm:rounded-b-lg">
          {showLast && (
            <button onClick={() => setShowLast(false)} className="flex-1 py-3 rounded-lg border border-gray-300 text-gray-700 text-lg">
              חזרה לליקוט
            </button>
          )}
          {!showLast && wave && wave.cells.length > 0 && (
            <button
              onClick={start}
              disabled={!stops.length}
              className="flex-1 py-3 rounded-lg bg-blue-600 text-white text-lg font-semibold hover:bg-blue-700 disabled:opacity-50"
            >
              התחל ליקוט
            </button>
          )}
          {!showLast && state.started && !finished && (
            <>
              <button
                onClick={() => setState(prev => ({ ...prev, index: Math.max(0, prev.index - 1) }))}
                disabled={state.index === 0}
                className="px-3 py-3 rounded-lg border border-gray-300 text-gray-600 disabled:opacity-40"
                aria-label="המדף הקודם"
              >
                <ChevronRight size={22} />
              </button>
              <button onClick={() => mark("missing")} className="px-5 py-3 rounded-lg border border-amber-400 text-amber-800 font-semibold">
                חסר
              </button>
              <button onClick={() => mark("picked")} className="flex-1 py-3 rounded-lg bg-blue-600 text-white text-lg font-semibold hover:bg-blue-700">
                נאסף
              </button>
            </>
          )}
          {!showLast && finished && (
            <div className="flex-1 flex flex-col gap-2">
              {unpacked > 0 && (
                <p className="text-sm text-amber-800 text-center">
                  {unpacked === 1 ? "תא אחד עוד לא נארז" : `${unpacked} תאים עוד לא נארזו`}. אחרי "הגל הבא" הם נשארים תחת "הגל הקודם"
                </p>
              )}
              <div className="flex gap-3">
                {stops.length > 0 && (
                  <button
                    onClick={() => setState(prev => ({ ...prev, packing: false, index: Math.max(0, stops.length - 1) }))}
                    className="px-4 py-3 rounded-lg border border-gray-300 text-gray-600"
                  >
                    חזרה
                  </button>
                )}
                <button onClick={nextWave} className="flex-1 py-3 rounded-lg bg-blue-600 text-white text-lg font-semibold hover:bg-blue-700">
                  הגל הבא
                </button>
              </div>
            </div>
          )}
          {!showLast && wave && !wave.cells.length && (
            <button onClick={onClose} className="flex-1 py-3 rounded-lg border border-gray-300 text-gray-700">סגור</button>
          )}
        </div>
      </div>
    </div>
  );
};
