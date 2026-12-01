import React, { useMemo, useState } from "react";
import { Pencil, AlertTriangle, RefreshCcw, ExternalLink } from "lucide-react";
import type { OrderDetails } from "../../types/order";
import { useOrderFastDeliveryDecision } from "../../hooks/useOrderFastDeliveryDecision";
import type { DeliveryTaskResponse } from "../../services/delivery/types";

const CARRIERS: Record<string, string> = { negevExpress: "נגב", negevTovala: "נגב", mahirLi: "מהיר לי", zipGo: "זיפגו" };

// Negev's older shipments live only in its portal, which is served over http and has no tracking token.
const HTTP_CARRIER_HOSTS = new Set(["crm.negevdelivery.co.il"]);

const safeLink = (value?: string) => {
  try {
    if (!value) return "";
    const url = new URL(value);
    return url.protocol === "https:" || (url.protocol === "http:" && HTTP_CARRIER_HOSTS.has(url.hostname)) ? value : "";
  } catch {
    return "";
  }
};

/** The carrier's shipment number and a direct link to that shipment on the carrier's site. */
const CarrierTracking: React.FC<{ shipments: DeliveryTaskResponse[] }> = ({ shipments }) => {
  const live = shipments.filter((s) => !s.cancelled && s.track_number && String(s.track_number).replace(/0/g, ""));
  if (!live.length) return null;
  return (
    <div className="flex flex-col items-end gap-2 text-left">
      {live.map((s) => {
        const carrier = CARRIERS[s.provider] ?? "חברת המשלוחים";
        const tracking = safeLink(s.track_url);
        // No tracking page from the carrier: fall back to the shipment's own page/label there.
        const link = tracking || safeLink(s.print_label);
        return (
          <div key={`${s.provider}:${s.track_number}`} className="flex flex-col items-end gap-1">
            <div className="text-sm text-slate-500">מספר משלוח ב{carrier}</div>
            <div className="flex items-center gap-2">
              <span dir="ltr" className="font-mono text-base font-semibold text-slate-900 select-all">
                {s.track_number}
              </span>
              {link && (
                <a
                  href={link}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-3 py-1 text-sm font-semibold text-blue-700 hover:bg-blue-100"
                  title={tracking ? `עמוד המעקב של המשלוח ב${carrier}` : `פרטי המשלוח ב${carrier}`}
                >
                  {tracking ? "מעקב משלוח" : "פרטי המשלוח"}
                  <ExternalLink size={14} aria-hidden="true" />
                </a>
              )}
            </div>
            {s.negev_status_label && <div className="text-xs text-slate-500">{s.negev_status_label}</div>}
          </div>
        );
      })}
    </div>
  );
};

const badgeClasses = (type: "fast" | "regular" | "needs_review") => {
  switch (type) {
    case "fast":
      return "bg-emerald-50 text-emerald-800 border-emerald-200";
    case "needs_review":
      return "bg-amber-50 text-amber-800 border-amber-200";
    default:
      return "bg-slate-50 text-slate-800 border-slate-200";
  }
};

export const FastDeliveryDecisionCard: React.FC<{ order: OrderDetails; shipments?: DeliveryTaskResponse[] }> = ({
  order,
  shipments = [],
}) => {
  const { decision, isLoading, decisionError, autoDecideIfNeeded, manualOverride, retryWooSync } =
    useOrderFastDeliveryDecision(order);

  const [pickerOpen, setPickerOpen] = useState(false);

  React.useEffect(() => {
    // Auto decide on first open
    autoDecideIfNeeded();
  }, [order.id, autoDecideIfNeeded]);

  const label = useMemo(() => {
    if (isLoading && !decision) return "מחשב...";
    if (decisionError && !decision) return "שגיאה";
    if (!decision) return "לא נקבע";
    if (decision.decisionState === "needs_review") return "דורש בדיקה";
    return decision.deliveryType === "fast" ? "להיום" : "רגיל";
  }, [decision, decisionError, isLoading]);

  const badgeType = useMemo(() => {
    if (!decision) return "needs_review" as const;
    if (decision.decisionState === "needs_review") return "needs_review" as const;
    return decision.deliveryType === "fast" ? "fast" : "regular";
  }, [decision]);

  return (
    <div className="bg-white rounded-lg border p-4 mb-4" dir="rtl">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-sm text-slate-500 mb-1">סוג משלוח</div>
          <div className="flex items-center gap-2">
            <div
              className={`inline-flex items-center gap-2 px-3 py-1 rounded-full border text-sm ${badgeClasses(
                badgeType
              )}`}
              title={(decision?.checks || [])
                .map(
                  (c) =>
                    `${c.ok ? "✔" : "✖"} ${c.label}${c.detail ? ` — ${c.detail}` : ""}`
                )
                .join("\n")}
            >
              <span>{label}</span>
              {decision?.decisionState === "manual" && (
                <span className="text-xs opacity-70">(ידני)</span>
              )}
            </div>

            <button
              type="button"
              onClick={() => setPickerOpen((v) => !v)}
              className="p-2 rounded hover:bg-slate-100"
              title="שינוי"
              aria-label="שינוי"
            >
              <Pencil size={16} />
            </button>
          </div>

          {decision?.decisionState === "needs_review" && (
            <div className="text-xs text-amber-700 mt-2">חסר מידע מלא, נדרש לוודא ידנית</div>
          )}

          {decisionError && (
            <div className="flex items-center gap-2 text-xs text-amber-700 mt-2">
              <AlertTriangle size={14} />
              <span>{decisionError}</span>
              {!decision && (
                <button
                  type="button"
                  onClick={autoDecideIfNeeded}
                  className="underline"
                  disabled={isLoading}
                >
                  נסה שוב
                </button>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-col items-end gap-3">
        <CarrierTracking shipments={shipments} />
        {decision?.wooSyncError && (
          <div className="flex items-center gap-2 text-amber-700">
            <AlertTriangle size={18} />
            <div className="text-xs">
              עדכון הערה ל־WooCommerce נכשל
              <div>
                <button
                  type="button"
                  onClick={retryWooSync}
                  className="inline-flex items-center gap-1 mt-1 text-xs underline"
                >
                  <RefreshCcw size={14} />
                  נסה שוב
                </button>
              </div>
            </div>
          </div>
        )}
        </div>
      </div>

      {pickerOpen && (
        <div className="mt-3 flex gap-2">
          <button
            type="button"
            onClick={() => {
              setPickerOpen(false);
              manualOverride("fast");
            }}
            className="px-3 py-2 rounded-lg border hover:bg-slate-50"
            disabled={isLoading}
          >
            להיום
          </button>
          <button
            type="button"
            onClick={() => {
              setPickerOpen(false);
              manualOverride("regular");
            }}
            className="px-3 py-2 rounded-lg border hover:bg-slate-50"
            disabled={isLoading}
          >
            רגיל
          </button>
          <button
            type="button"
            onClick={() => setPickerOpen(false)}
            className="px-3 py-2 rounded-lg border hover:bg-slate-50"
          >
            סגור
          </button>
        </div>
      )}
    </div>
  );
};
