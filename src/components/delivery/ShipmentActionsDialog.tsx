import { useEffect, useRef, useState } from 'react';
import { Loader2, PackagePlus, RefreshCw, Trash2, X } from 'lucide-react';
import type { OrderDetails } from '../../types/order';
import type { DeliveryTaskResponse, ShipmentLookupCandidate } from '../../services/delivery/types';
import { getPrintLabelSource } from '../../services/delivery/validation/response';
import { ExistingShipments } from './ExistingShipments';

interface Props {
  order: OrderDetails;
  companyName: string;
  shipments: DeliveryTaskResponse[];
  isChecking: boolean;
  isBusy: boolean;
  message: string;
  canRequestAdditional: boolean;
  resultUnknown?: boolean;
  relatedShipments?: ShipmentLookupCandidate[];
  checkedAt?: string;
  lookupCompleted?: boolean;
  negevExternalRef?: string;
  onResolveNegev?: (choice: { acceptedRef: string } | { noShipment: true }) => Promise<void>;
  onAdditional: () => void;
  onCancelShipment: (shipment: DeliveryTaskResponse) => Promise<boolean>;
  onCheck: () => void;
  onClose: () => void;
}

export function ShipmentActionsDialog({ order, companyName, shipments, isChecking, isBusy,
  message, canRequestAdditional, resultUnknown, relatedShipments = [], checkedAt, lookupCompleted, negevExternalRef, onResolveNegev, onAdditional, onCancelShipment, onCheck, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancelling = useRef(false);
  const [selectedNumber, setSelectedNumber] = useState('');
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [error, setError] = useState('');
  const [confirmAdditional, setConfirmAdditional] = useState(false);
  const [neRef, setNeRef] = useState('');
  const [confirmNone, setConfirmNone] = useState(false);
  const [resolving, setResolving] = useState(false);
  const resolve = async (choice: { acceptedRef: string } | { noShipment: true }) => {
    if (!onResolveNegev || resolving) return;
    setResolving(true); setError('');
    try { await onResolveNegev(choice); setConfirmNone(false); setNeRef(''); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'לא ניתן היה לעדכן את המשלוח.'); }
    finally { setResolving(false); }
  };
  const active = shipments.filter(shipment => !shipment.cancelled);
  const selected = active.find(shipment => String(shipment.track_number) === selectedNumber) ?? active[0];
  const busy = isBusy || isChecking;
  const notice = lookupCompleted && relatedShipments.length > 0
    ? relatedShipments.length === 1
      ? relatedShipments[0].order_reference ? 'נמצא משלוח. בדקו שהוא להזמנה הזאת.' : 'נמצא משלוח. חסר בו מספר הזמנה.'
      : 'נמצאו משלוחים. בדקו לאיזו הזמנה הם שייכים.'
    : message;
  const cancelHint = selected?.can_cancel ? 'מבטל רק את המשלוח שנבחר. יידרש אישור.'
    : selected?.delivered ? 'המשלוח כבר נמסר ולכן אי אפשר לבטל אותו.'
    : selected?.negev_ref ? `לביטול פנו לנגב עם ${selected.negev_ref}. לאחר האישור, לחצו על בדיקת מצב.`
    : 'הביטול אינו זמין כרגע בחברת המשלוחים.';

  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    const element = dialog.current;
    element?.showModal();
    return () => { element?.close(); previousFocus?.focus(); };
  }, []);

  const cancel = async () => {
    if (!selected || busy || cancelling.current) return;
    cancelling.current = true;
    setError('');
    try {
      if (await onCancelShipment(selected)) onClose();
      else { setConfirmCancel(false); setError('הביטול לא אושר. בדקו את מצב המשלוח לפני ניסיון נוסף.'); }
    } finally { cancelling.current = false; }
  };

  return <dialog ref={dialog} aria-labelledby="shipment-actions-title" aria-describedby="shipment-actions-description"
    dir="rtl" onCancel={event => { event.preventDefault(); if (!isBusy) onClose(); }}
    className="m-auto w-[calc(100%-2rem)] max-w-sm rounded-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-slate-900/40">
    <div className="px-5 pt-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 id="shipment-actions-title" className="text-lg font-bold">{companyName}</h2>
          <p id="shipment-actions-description" className="mt-1 text-sm text-slate-500">הזמנה #{order.order_number || order.id}</p>
        </div>
        <button type="button" onClick={onClose} disabled={isBusy} aria-label="סגירת חלונית משלוחים"
          className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 disabled:opacity-40"><X size={20} /></button>
      </div>
    </div>
    <div className="max-h-[70dvh] space-y-3 overflow-y-auto p-5" aria-busy={busy}>
      {isChecking ? <p role="status" className="flex items-center gap-2 py-4"><Loader2 className="animate-spin" size={18} />בודק…</p> : <>
        {(error || notice) && <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{error || notice}</p>}
        {checkedAt && Number.isFinite(Date.parse(checkedAt)) && <p className="text-xs text-slate-500">נבדק {new Date(checkedAt).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</p>}
        {relatedShipments.map(candidate => {
          const link = getPrintLabelSource(candidate.control_panel_link);
          return <div key={`${candidate.provider}:${candidate.track_number}`} className="space-y-2 rounded-xl border border-slate-200 p-3 text-sm">
            <p className="font-semibold"><span dir="ltr">#{candidate.track_number}</span>{candidate.company_name && candidate.company_name !== companyName ? ` · ${candidate.company_name}` : ''} · {candidate.carrier_status}</p>
            <details className="text-slate-600">
              <summary className="cursor-pointer">כתובת וטלפון</summary>
              <p className="mt-2">{candidate.destination}</p>
              {candidate.order_reference && <p>מספר הזמנה: {candidate.order_reference}</p>}
            </details>
            {link?.type === 'url' && <a href={link.value} target="_blank" rel="noopener noreferrer" className="inline-block font-semibold text-blue-700 underline">פרטי משלוח</a>}
          </div>;
        })}
        {negevExternalRef && onResolveNegev && <div className="space-y-3 rounded-xl border-2 border-amber-400 bg-amber-50 p-4 text-sm text-amber-950">
          <h3 className="font-bold">בדקו בפורטל נגב אם המשלוח נוצר</h3>
          <p>החיבור לנגב נפל באמצע ההפקה, ולא ידוע אם המשלוח נקלט. כדי לא ליצור משלוח כפול, ההפקה נעולה עד שתבדקו.</p>
          <ol className="list-decimal space-y-1 pr-5">
            <li>פתחו את הפורטל של נגב וחפשו את האסמכתה: <span dir="ltr" className="select-all font-mono font-semibold">{negevExternalRef}</span></li>
            <li>יש משלוח? הדביקו כאן את המספר שלו (NE-…) והמדבקה תחזור להדפסה.</li>
            <li>אין משלוח? אשרו, וההפקה תיפתח מחדש.</li>
          </ol>
          <div className="flex gap-2">
            <input dir="ltr" value={neRef} onChange={event => setNeRef(event.target.value.trim().toUpperCase())} placeholder="NE-1234567"
              aria-label="מספר משלוח נגב" className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white p-2 font-mono" />
            <button onClick={() => void resolve({ acceptedRef: neRef })} disabled={busy || resolving || !/^NE-[0-9]+$/.test(neRef)}
              className="rounded-lg bg-blue-600 px-3 py-2 font-semibold text-white disabled:opacity-50">{resolving ? 'מאמת…' : 'יש משלוח'}</button>
          </div>
          {confirmNone ? <div className="space-y-2 rounded-lg border border-red-200 bg-white p-3">
            <p className="font-semibold text-red-800">בדקתם בפורטל והאסמכתה לא מופיעה?</p>
            <button onClick={() => void resolve({ noShipment: true })} disabled={busy || resolving} className="rounded-lg bg-red-700 px-3 py-2 font-semibold text-white disabled:opacity-50">כן, אין משלוח. פתח הפקה</button>
            <button onClick={() => setConfirmNone(false)} disabled={resolving} className="mr-2 rounded-lg border bg-white px-3 py-2">חזרה</button>
          </div> : <button onClick={() => setConfirmNone(true)} disabled={busy || resolving} className="font-semibold text-red-800 underline disabled:opacity-50">אין משלוח בפורטל</button>}
        </div>}
        {confirmAdditional ? <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4">
          <h3 className="font-bold">להפיק משלוח חדש?</h3>
          <p className="text-sm">ייתכן שכבר יש משלוח. החדש לא יבטל אותו.</p>
          <button onClick={onAdditional} disabled={busy} className="rounded-lg bg-blue-600 px-4 py-2 font-semibold text-white disabled:opacity-50">המשך להפקה</button>
          <button onClick={() => setConfirmAdditional(false)} disabled={busy} className="mr-2 rounded-lg border bg-white px-4 py-2">חזרה</button>
        </div> : <>
        {selected && <>
          {!message && <p className="rounded-lg bg-blue-50 p-3 text-sm text-blue-900">{selected.delivered ? 'המשלוח נמסר.' : 'המדבקה מוכנה.'}</p>}
          {active.length > 1 ? <label className="block text-sm font-semibold">משלוח
            <select aria-label="בחירת משלוח" value={String(selected.track_number)} disabled={busy}
              onChange={event => { setSelectedNumber(event.target.value); setConfirmCancel(false); setError(''); }}
              className="mt-2 w-full rounded-lg border border-slate-300 bg-white p-3">
              {active.map(shipment => <option key={shipment.track_number} value={String(shipment.track_number)}>משלוח #{shipment.track_number}</option>)}
            </select>
          </label> : <p className="text-sm text-slate-500">משלוח <span dir="ltr">#{selected.track_number}</span></p>}
          {confirmCancel ? <div className="space-y-4 rounded-xl border border-red-200 bg-red-50 p-4">
            <h3 className="font-bold">לבטל משלוח #{selected.track_number}?</h3>
            <div className="flex flex-wrap gap-2">
              <button onClick={() => void cancel()} disabled={busy} title="ביטול המשלוח שנבחר בלבד, ללא יצירת משלוח חדש" className="rounded-lg bg-red-700 px-4 py-2 font-semibold text-white disabled:opacity-50">{isBusy ? 'מבטל ומוודא…' : 'כן, בטל'}</button>
              <button onClick={() => setConfirmCancel(false)} disabled={busy} className="rounded-lg border border-red-200 bg-white px-4 py-2">חזרה</button>
            </div>
          </div> : <div className="space-y-2">
            <ExistingShipments order={order} shipments={[selected]} />
            <div className="group relative">
              <button onClick={() => resultUnknown ? setConfirmAdditional(true) : onAdditional()} disabled={busy || !canRequestAdditional} aria-describedby="additional-shipment-hint"
                className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-200 px-4 py-3 font-medium hover:bg-slate-50 disabled:opacity-50">
                <PackagePlus size={18} aria-hidden="true" /><span>משלוח נוסף</span>
              </button>
              <span id="additional-shipment-hint" role="tooltip" className="pointer-events-none absolute bottom-full right-0 z-10 mb-2 hidden w-full rounded-lg bg-slate-800 p-2 text-center text-xs text-white group-hover:block group-focus-within:block">משלוח נוסף ב{companyName}. המשלוחים הקיימים לא יבוטלו.</span>
            </div>
            <div className="group relative" tabIndex={!selected.can_cancel ? 0 : undefined} aria-describedby="cancel-shipment-hint">
              <button onClick={() => setConfirmCancel(true)} disabled={busy || !selected.can_cancel} aria-describedby="cancel-shipment-hint"
                className="flex w-full items-center justify-center gap-2 rounded-lg px-4 py-3 text-red-700 hover:bg-red-50 disabled:text-slate-400">
                <Trash2 size={18} aria-hidden="true" /><span>בטל משלוח</span>
              </button>
              <span id="cancel-shipment-hint" role="tooltip" className="pointer-events-none absolute bottom-full right-0 z-10 mb-2 hidden w-full rounded-lg bg-slate-800 p-2 text-center text-xs text-white group-hover:block group-focus-within:block">{cancelHint}</span>
            </div>
          </div>}
        </>}
        {!selected && <>
          {!message && <p className="py-3">לא נמצאה מדבקה למשלוח בחברה זו.</p>}
          {canRequestAdditional && <button onClick={() => resultUnknown ? setConfirmAdditional(true) : onAdditional()} disabled={busy}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-3 font-semibold text-white disabled:opacity-50">
            <PackagePlus size={18} aria-hidden="true" /><span>{resultUnknown ? 'הפק משלוח חדש' : 'משלוח נוסף'}</span>
          </button>}
        </>}
        </>}
      </>}
      <button onClick={() => { setError(''); setConfirmCancel(false); setConfirmAdditional(false); onCheck(); }} disabled={busy} title="בדוק מצב עדכני בחברת המשלוחים" className="mx-auto flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-800 disabled:opacity-50"><RefreshCw size={13} aria-hidden="true" /><span>בדוק מצב משלוח</span></button>
    </div>
  </dialog>;
}
