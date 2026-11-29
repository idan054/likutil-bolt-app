import React, { useEffect, useMemo, useState } from "react";
import { X, Check, ChevronRight, AlertTriangle, ShoppingCart, MapPin, History } from "lucide-react";
import type { OrderSummary } from "../../types/order";
import type { PickingRoute } from "../../utils/pickingRoute";
import { buildPickingWave, type CartCell, type PickingWave } from "../../utils/pickingWave";

type Mark = "picked" | "missing";

/** A wave already taken off the cart: which order went into which compartment. */
interface DoneWave {
  at: string;
  cells: { cell: number; orderId: number; orderNumber: number }[];
}

interface SavedWave {
  orderIds: number[];
  index: number;
  started: boolean;
  marks: Record<string, Mark>;
  done: { date: string; ids: number[]; waves?: DoneWave[] };
}

interface WavePickingModalProps {
  orders: OrderSummary[];
  route: PickingRoute & { cart: readonly CartCell[] };
  storageKey: string;
  onClose: () => void;
}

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

const customerName = (order: OrderSummary) =>
  [order.billing?.first_name, order.billing?.last_name].filter(Boolean).join(" ");

export const WavePickingModal: React.FC<WavePickingModalProps> = ({ orders, route, storageKey, onClose }) => {
  const [state, setState] = useState<SavedWave>(() => {
    const saved = readSaved(storageKey);
    const done = saved?.done?.date === today() ? saved.done : { date: today(), ids: [] };
    const byId = new Map(orders.map(order => [order.id, order]));
    // Resume a wave in progress only while all its orders are still waiting.
    if (saved?.orderIds.length && saved.orderIds.every(id => byId.has(id))) return { ...saved, done };
    return { orderIds: [], index: 0, started: false, marks: {}, done };
  });

  const wave: PickingWave = useMemo(() => {
    if (state.orderIds.length) {
      const byId = new Map(orders.map(order => [order.id, order]));
      const inWave = state.orderIds.map(id => byId.get(id)).filter((order): order is OrderSummary => Boolean(order));
      const rest = orders.filter(order => !state.orderIds.includes(order.id) && !state.done.ids.includes(order.id));
      const built = buildPickingWave(inWave, route, route.cart);
      const others = buildPickingWave(rest, route, route.cart);
      return { ...built, oversize: others.oversize, waiting: rest.length - others.oversize.length };
    }
    return buildPickingWave(orders.filter(order => !state.done.ids.includes(order.id)), route, route.cart);
  }, [orders, route, state.orderIds, state.done.ids]);

  useEffect(() => {
    if (!state.orderIds.length && wave.cells.length) {
      setState(prev => ({ ...prev, orderIds: wave.cells.map(entry => entry.order.id) }));
    }
  }, [state.orderIds.length, wave.cells]);

  useEffect(() => { writeSaved(storageKey, state); }, [state, storageKey]);

  const stops = wave.stops;
  const finished = state.started && state.index >= stops.length;
  const stop = stops[Math.min(state.index, stops.length - 1)];

  const mark = (value: Mark) => {
    // Read the stop from the latest progress, so a quick second tap marks the next shelf, not this one again.
    setState(prev => {
      const current = stops[prev.index];
      if (!current) return prev;
      return { ...prev, marks: { ...prev.marks, [current.key]: value }, index: prev.index + 1 };
    });
  };

  const [showHistory, setShowHistory] = useState(false);
  const doneWaves = state.done.waves ?? [];
  // Orders closed by the version that did not record compartments. Each wave kept its orders in compartment
  // order (1, 2, 3...), so groups of a full cart give back the compartments as long as every wave was full.
  const recorded = new Set(doneWaves.flatMap(entry => entry.cells.map(cell => cell.orderId)));
  const unrecorded = state.done.ids.filter(id => !recorded.has(id));
  const unrecordedWaves = Array.from({ length: Math.ceil(unrecorded.length / route.cart.length) },
    (_, index) => unrecorded.slice(index * route.cart.length, (index + 1) * route.cart.length));
  const orderNumberOf = (id: number) => orders.find(order => order.id === id)?.order_number ?? id;

  const nextWave = () => {
    const record: DoneWave = {
      at: new Date().toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" }),
      cells: wave.cells.map(({ cell, order }) => ({ cell: cell.number, orderId: order.id, orderNumber: order.order_number ?? order.id })),
    };
    setState(prev => ({
      orderIds: [],
      index: 0,
      started: false,
      marks: {},
      done: {
        date: today(),
        ids: [...prev.done.ids, ...prev.orderIds],
        waves: [...(prev.done.waves ?? []), record],
      },
    }));
  };

  const missingFor = (orderId: number) =>
    stops.filter(s => state.marks[s.key] === "missing" && s.drops.some(drop => drop.orderId === orderId));

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 sm:p-4">
      <div className="bg-white w-full h-full sm:h-auto sm:max-h-[90vh] sm:max-w-xl sm:rounded-lg flex flex-col" dir="rtl">
        <div className="p-4 border-b flex items-center justify-between flex-shrink-0">
          <div className="flex items-center gap-2">
            <ShoppingCart className="text-blue-600" size={22} />
            <h3 className="text-lg font-semibold">ליקוט מרוכז</h3>
            {state.started && !finished && (
              <span className="text-sm text-gray-500">מדף {state.index + 1} מתוך {stops.length}</span>
            )}
          </div>
          <div className="flex items-center">
            {(doneWaves.length > 0 || unrecorded.length > 0) && (
              <button
                onClick={() => setShowHistory(value => !value)}
                className={`flex items-center gap-1 px-3 py-2 rounded-lg text-sm ${showHistory ? "bg-blue-50 text-blue-700" : "text-gray-600 hover:bg-gray-100"}`}
              >
                <History size={18} />
                גלים קודמים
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
          {showHistory && (
            <div className="space-y-4">
              {[...doneWaves].reverse().map((entry, index) => (
                <div key={`${entry.at}-${index}`} className="rounded-lg border border-gray-200">
                  <div className="px-3 py-2 border-b bg-gray-50 text-sm text-gray-600 rounded-t-lg">
                    גל {doneWaves.length - index} · {entry.at}
                  </div>
                  {entry.cells.map(cell => (
                    <div key={cell.cell} className="flex items-center gap-4 px-3 py-2 border-b last:border-b-0">
                      <div className="w-10 h-10 rounded-lg bg-blue-600 text-white text-xl font-bold flex items-center justify-center">{cell.cell}</div>
                      <div className="text-lg font-semibold">הזמנה #{cell.orderNumber}</div>
                    </div>
                  ))}
                </div>
              ))}
              {unrecordedWaves.map((ids, index) => (
                <div key={`old-${index}`} className="rounded-lg border border-amber-200">
                  <div className="px-3 py-2 border-b bg-amber-50 text-sm text-amber-800 rounded-t-lg">
                    נאסף לפני שהתאים נרשמו · לפי סדר הגל
                  </div>
                  {ids.map((id, position) => (
                    <div key={id} className="flex items-center gap-4 px-3 py-2 border-b last:border-b-0">
                      <div className="w-10 h-10 rounded-lg bg-amber-500 text-white text-xl font-bold flex items-center justify-center">{position + 1}</div>
                      <div className="text-lg font-semibold">הזמנה #{orderNumberOf(id)}</div>
                    </div>
                  ))}
                </div>
              ))}
              {unrecorded.length > route.cart.length && (
                <p className="text-xs text-amber-800">המספרים בכתום נכונים כשכל גל קודם היה מלא ({route.cart.length} הזמנות).</p>
              )}
            </div>
          )}

          {!showHistory && !wave.cells.length && (
            <div className="text-center py-10 text-gray-600">
              <p className="text-lg font-medium">אין הזמנות לליקוט מרוכז</p>
              {wave.oversize.length > 0 && (
                <p className="mt-2 text-sm">נשארו רק הזמנות גדולות מהעגלה. לקט אותן מתוך מסך ההזמנה.</p>
              )}
            </div>
          )}

          {!showHistory && wave.cells.length > 0 && !state.started && (
            <div className="space-y-3">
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
                  <div className="text-sm text-gray-500 text-left">{loadKg} מתוך {cell.capacityKg} גלילים</div>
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

          {!showHistory && state.started && !finished && stop && (
            <div className="flex flex-col items-center text-center gap-4">
              <div className="flex items-center gap-2 text-5xl font-bold tracking-wide text-gray-900" dir="ltr">
                <MapPin className="text-blue-600" size={36} />
                {stop.location?.primary ?? stop.sku ?? "—"}
              </div>
              {!stop.location && <div className="text-sm text-amber-700">אין מיקום מדף למק״ט הזה</div>}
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

          {!showHistory && finished && (
            <div className="space-y-3">
              <p className="text-lg font-semibold">הגל נאסף. לאריזה:</p>
              {wave.cells.map(({ cell, order }) => {
                const missing = missingFor(order.id);
                return (
                  <div key={cell.number} className={`rounded-lg border p-3 ${missing.length ? "border-amber-300 bg-amber-50" : "border-green-300 bg-green-50"}`}>
                    <div className="flex items-center justify-between">
                      <span className="font-bold">תא {cell.number} · הזמנה #{order.order_number ?? order.id}</span>
                      {missing.length
                        ? <span className="flex items-center gap-1 text-amber-800 text-sm"><AlertTriangle size={16} />חסר</span>
                        : <span className="flex items-center gap-1 text-green-700 text-sm"><Check size={16} />מלא</span>}
                    </div>
                    {missing.map(s => {
                      const quantity = s.drops.find(drop => drop.orderId === order.id)?.quantity;
                      return <div key={s.key} className="text-sm text-amber-900 mt-1">{s.name} × {quantity}</div>;
                    })}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="p-4 border-t bg-gray-50 flex gap-3 flex-shrink-0 sm:rounded-b-lg">
          {showHistory && (
            <button onClick={() => setShowHistory(false)} className="flex-1 py-3 rounded-lg border border-gray-300 text-gray-700 text-lg">
              חזרה לליקוט
            </button>
          )}
          {!showHistory && wave.cells.length > 0 && !state.started && (
            <button
              onClick={() => setState(prev => ({ ...prev, started: true, index: 0 }))}
              disabled={!stops.length}
              className="flex-1 py-3 rounded-lg bg-blue-600 text-white text-lg font-semibold hover:bg-blue-700 disabled:opacity-50"
            >
              התחל ליקוט
            </button>
          )}
          {!showHistory && state.started && !finished && (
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
          {!showHistory && finished && (
            <>
              <button
                onClick={() => setState(prev => ({ ...prev, index: Math.max(0, stops.length - 1) }))}
                className="px-4 py-3 rounded-lg border border-gray-300 text-gray-600"
              >
                חזרה
              </button>
              <button onClick={nextWave} className="flex-1 py-3 rounded-lg bg-blue-600 text-white text-lg font-semibold hover:bg-blue-700">
                הגל הבא
              </button>
            </>
          )}
          {!showHistory && !wave.cells.length && (
            <button onClick={onClose} className="flex-1 py-3 rounded-lg border border-gray-300 text-gray-700">סגור</button>
          )}
        </div>
      </div>
    </div>
  );
};
