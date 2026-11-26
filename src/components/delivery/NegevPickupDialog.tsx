import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, RefreshCw, X } from 'lucide-react';
import type { OrderDetails } from '../../types/order';
import { mapOrderToDeliveryTask } from '../../services/delivery/mappers';
import { getNegevPickup, requestNegevPickup, type NegevPickupState } from '../../services/delivery/api/delivery';

interface Props {
  order: OrderDetails;
  provider: string;
  companyName: string;
  onClose: () => void;
}

const row = (label: string, value?: string | number) => value
  ? <div className="flex justify-between gap-3"><dt className="shrink-0 text-slate-500">{label}</dt><dd className="text-left font-medium">{value}</dd></div>
  : null;

// Asks Negev to collect a parcel from the customer. Nothing is sent before the explicit confirm button.
export function NegevPickupDialog({ order, provider, companyName, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const sending = useRef(false);
  const [state, setState] = useState<NegevPickupState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [packages, setPackages] = useState('1');
  const [note, setNote] = useState('');

  const check = useCallback(async () => {
    setLoading(true); setError('');
    try { setState(await getNegevPickup(String(order.id), provider)); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'לא ניתן לבדוק כרגע.'); }
    finally { setLoading(false); }
  }, [order.id, provider]);

  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    const element = dialog.current;
    element?.showModal();
    void check();
    return () => { element?.close(); previousFocus?.focus(); };
  }, [check]);

  let request: ReturnType<typeof mapOrderToDeliveryTask> | null = null;
  let invalid = '';
  try { request = { ...mapOrderToDeliveryTask(order, packages || '0'), customer_note: note.trim().slice(0, 200) }; }
  catch (reason) { invalid = (reason instanceof Error ? reason.message : 'פרטי ההזמנה חסרים').replace('לא ניתן ליצור משלוח: ', ''); }

  const send = async (retryRevision?: string) => {
    if (!request || busy || sending.current) return;
    sending.current = true; setBusy(true); setError('');
    try {
      const result = await requestNegevPickup(request, provider, retryRevision);
      setState(result.state);
      if (result.duplicate && result.state.state === 'created') setError('כבר קיימת בקשת איסוף להזמנה הזאת. לא נשלחה בקשה נוספת.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'הבקשה לא אושרה.');
      // The server keeps the truth about a request that may have reached Negev.
      try { setState(await getNegevPickup(String(order.id), provider)); } catch { /* the error above stays on screen */ }
    } finally { sending.current = false; setBusy(false); }
  };

  const pickup = state?.pickup;
  const shipping = request?.shipping;
  const address = shipping ? [shipping.address_1, shipping.address_2].filter(Boolean).join(', ') + ', ' + shipping.city : '';
  const phone = order.shipping.phone?.trim() || order.billing.phone?.trim() || '';

  return <dialog ref={dialog} aria-labelledby="pickup-title" dir="rtl"
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
    className="m-auto w-[calc(100%-2rem)] max-w-sm rounded-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-slate-900/40">
    <div className="flex items-start justify-between gap-4 px-5 pt-5">
      <div>
        <h2 id="pickup-title" className="text-lg font-bold">איסוף מלקוח</h2>
        <p className="mt-1 text-sm text-slate-500">{companyName} · הזמנה #{order.order_number || order.id}</p>
      </div>
      <button type="button" onClick={onClose} disabled={busy} aria-label="סגירה"
        className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 disabled:opacity-40"><X size={20} /></button>
    </div>
    <div className="max-h-[70dvh] space-y-3 overflow-y-auto p-5" aria-busy={loading || busy}>
      {loading ? <p role="status" className="flex items-center gap-2 py-4"><Loader2 className="animate-spin" size={18} />בודק…</p> : <>
        {(error || state?.message) && <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{error || state?.message}</p>}

        {state && pickup && <div className="space-y-2 rounded-xl border border-slate-200 p-4 text-sm">
          <p className="font-bold">{state.state === 'created' ? 'בקשת האיסוף נשלחה לנגב' : 'בקשת איסוף שלא אושרה'}</p>
          <dl className="space-y-1">
            {row('מצב', pickup.negev_status_label)}
            {row('מספר משלוח', pickup.track_number)}
            {row('מספר בקשה בנגב', pickup.negev_ref)}
            {row('אסמכתה', pickup.external_ref)}
            {row('איסוף מ', pickup.address)}
            {row('איש קשר', [pickup.contact, pickup.phone].filter(Boolean).join(' · '))}
            {row('חבילות', pickup.packages)}
            {row('הערה לשליח', pickup.note)}
          </dl>
          {pickup.track_url && <a href={pickup.track_url} target="_blank" rel="noopener noreferrer" className="inline-block font-semibold text-blue-700 underline">מעקב בנגב</a>}
          {state.state === 'created' && <p className="text-xs text-slate-500">שינוי או ביטול של הבקשה נעשים מול נגב בטלפון.</p>}
        </div>}

        {state && (state.can_request || state.can_retry) && <div className="space-y-3">
          {invalid ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">אי אפשר לבקש איסוף: {invalid}</p> : <>
            {state.can_request && pickup && <p className="text-sm font-semibold">בקשת איסוף חדשה</p>}
            <dl className="space-y-1 rounded-xl bg-slate-50 p-4 text-sm">
              {row('איסוף מ', address)}
              {row('איש קשר', [shipping?.first_name, shipping?.last_name].filter(Boolean).join(' '))}
              {row('טלפון', phone)}
            </dl>
            <div className="flex gap-3">
              <label className="w-24 text-sm font-semibold">חבילות
                <input type="number" min={1} max={20} inputMode="numeric" value={packages} disabled={busy}
                  onChange={event => setPackages(event.target.value.replace(/\D/g, '').slice(0, 2))}
                  className="mt-1 w-full rounded-lg border border-slate-300 p-2 text-center" />
              </label>
              <label className="flex-1 text-sm font-semibold">הערה לשליח
                <input type="text" value={note} maxLength={200} disabled={busy} placeholder="לא חובה"
                  onChange={event => setNote(event.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 p-2 font-normal" />
              </label>
            </div>
            {state.can_retry && <p className="text-sm text-amber-900">שליחה חוזרת עלולה ליצור איסוף כפול. שלחו רק אחרי שבדקתם בנגב שהבקשה הקודמת לא נקלטה.</p>}
            <button type="button" onClick={() => void send(state.can_retry ? state.revision : undefined)} disabled={busy}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-3 font-semibold text-white disabled:opacity-50">
              {busy && <Loader2 className="animate-spin" size={18} aria-hidden="true" />}
              <span>{busy ? 'שולח לנגב…' : state.can_retry ? 'שלח שוב בקשת איסוף' : 'אישור והזמנת איסוף'}</span>
            </button>
          </>}
        </div>}
      </>}
      <button type="button" onClick={() => void check()} disabled={loading || busy}
        className="mx-auto flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-800 disabled:opacity-50"><RefreshCw size={13} aria-hidden="true" /><span>בדוק מצב איסוף</span></button>
    </div>
  </dialog>;
}
