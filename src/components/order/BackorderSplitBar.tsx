import React, { useState } from "react";
import { Loader2, PackageOpen } from "lucide-react";
import { toast } from "react-hot-toast";
import type { OrderDetails } from "../../types/order";
import { splitBackorderOrder } from "../../services/orders/orders.service";
import { showErrorToast } from "../../utils/error";

const REASONS: Record<string, string> = {
  busy: "ההזמנה מתעדכנת כרגע. נסה שוב בעוד רגע.",
  nothing_waiting: "אין בהזמנה פריט שמחכה לספק.",
  nothing_left: "כל ההזמנה מחכה לספק, אין מה לשלוח עכשיו.",
  status: "אפשר לפצל רק הזמנה בטיפול או בהשהיה.",
  unpaid: "ההזמנה עוד לא שולמה.",
  refunded: "בהזמנה יש החזר כספי. הפיצול נעשה במשרד.",
  already_child: "זו כבר הזמנת-בת.",
  not_retail: "הזמנה עסקית או תוספת. הפיצול נעשה במשרד.",
  together: "הלקוח בחר לקבל הכול במשלוח אחד.",
};

const STATUS_HE: Record<string, string> = {
  "on-hold": "מחכה לסחורה",
  processing: "מוכנה לליקוט",
  completed: "נשלחה",
  cancelled: "בוטלה",
};

interface Props {
  order: OrderDetails;
  onSplit: () => Promise<void> | void;
}

/** פריט שמחכה לספק: שולחים עכשיו את מה שיש, והשאר יוצא בהזמנת-בת כשהסחורה מגיעה. */
export const BackorderSplitBar: React.FC<Props> = ({ order, onSplit }) => {
  const [busy, setBusy] = useState(false);
  const split = order.s3_split;
  if (!split) return null;

  const moved = split.children.length > 0;
  if (!split.can_split && !moved && !split.parent && !split.promise_line) return null;

  const waitingText = split.waiting.map((w) => `${w.name} ×${w.qty}`).join(", ");

  const handleSplit = async () => {
    if (busy) return;
    const ok = window.confirm(
      `לשלוח עכשיו בלי: ${waitingText}?\n\nמה שמחכה לספק יעבור להזמנה נפרדת, בלי תשלום נוסף ובלי דמי משלוח, ויצא לליקוט לבד כשהסחורה תגיע.`
    );
    if (!ok) return;
    setBusy(true);
    try {
      const res = await splitBackorderOrder(String(order.id));
      if (res.ok) {
        toast.success(`פוצל. מה שמחכה לספק עבר להזמנה #${res.child_number}`);
        await onSplit();
      } else {
        toast.error(REASONS[res.error || ""] || "הפיצול לא בוצע. בדוק במשרד.");
      }
    } catch (error) {
      showErrorToast(error);
    } finally {
      setBusy(false);
    }
  };

  if (split.parent) {
    return (
      <div dir="rtl" className="my-3 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900">
        <div>הזמנת-בת של #{split.parent.number}. שולמה שם.</div>
        {split.promise_line && <div className="font-semibold">{split.promise_line}</div>}
      </div>
    );
  }

  return (
    <div dir="rtl" className="my-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 space-y-2">
      {split.promise_line && <div className="font-semibold">{split.promise_line}</div>}
      {split.can_split && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="font-semibold">מחכה לספק: </span>
            {waitingText}
          </div>
          <button
            type="button"
            onClick={() => void handleSplit()}
            disabled={busy}
            className="inline-flex items-center gap-2 rounded-lg bg-amber-600 px-4 py-2 font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <PackageOpen className="h-4 w-4" />}
            פצל ושלח עכשיו את מה שיש
          </button>
        </div>
      )}
      {moved && (
        <div>
          {split.children.map((c) => (
            <div key={c.id}>
              חלק מההזמנה עבר להזמנה #{c.number} ({STATUS_HE[c.status] || c.status}). אין ללקט אותו כאן.
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
