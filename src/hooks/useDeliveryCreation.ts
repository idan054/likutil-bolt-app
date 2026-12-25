import { useEffect, useRef, useState } from "react";
import { toast } from "react-hot-toast";
import { createDelivery, persistCourierMetaToOrder } from "../services/delivery/delivery.service";
import {
  getKeysByProgramType,
  useDeliveryIntegrations,
} from "./settings/useDeliveryIntegrations";
import { showErrorToast } from "../utils/error";
import { successMessages } from "../config/messages/success";
// import type { OrderDetails } from '../types/order';
import type { DeliveryTaskResponse, ShipmentState } from "../services/delivery/types";
import { OrderDetails } from "../types/order";
import { DeliveryProgramType } from "../components/settings/tabs/sections/delivery/marketplace/AddDeliveryCompanyCard";
import { useAuthState } from "react-firebase-hooks/auth";
import { auth } from "../config/firebase";
import { getReprintLabelUrl, getShipmentLabelUrl } from "../utils/shippingLabel";
import { getDeliveryCity } from "../services/delivery/mappers";
import { settingsStorage } from "../services/settings";
import { isValidDeliveryTaskResponse } from "../services/delivery/validation/response";
import { OrderChangedError } from "../services/orders/changedOrder";
import { cancelDeliveryShipment, getShipmentState, ShipmentBlockedError } from "../services/delivery/api/delivery";

interface UseDeliveryCreationProps {
  order?: OrderDetails;
  provider: string;
  onSuccess: (labelOpened: boolean) => void | Promise<void>;
  onChanged: (fresh: OrderDetails) => void;
}

export const useDeliveryCreation = ({
  order,
  provider,
  onSuccess,
  onChanged,
}: UseDeliveryCreationProps) => {
  const [isCreating, setIsCreating] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [isChecking, setIsChecking] = useState(true);
  const [shipmentBlocked, setShipmentBlocked] = useState(false);
  const [shipmentMessage, setShipmentMessage] = useState("");
  const [checkVersion, setCheckVersion] = useState(0);
  const [shipmentState, setShipmentState] = useState<ShipmentState | null>(null);
  const [additionalRevision, setAdditionalRevision] = useState<string | null>(null);
  const [checkFailed, setCheckFailed] = useState(false);
  const loadedKey = useRef('');
  const creatingRef = useRef(false);
  const [deliveryResponse, setDeliveryResponse] =
    useState<DeliveryTaskResponse | null>(null);
  const { activeIntegrations } =
    useDeliveryIntegrations();
  const [user] = useAuthState(auth);
  const userId = user?.uid ?? "";
  const settings = settingsStorage.get();
  const orderId = order?.id;
  const responseKey = JSON.stringify(["shipment-result", userId, settings?.authType,
    settings?.storeUrl, settings?.myShopifyUrl, orderId]);
  const checkEnabled = Boolean(orderId && userId);
  const onSuccessRef = useRef(onSuccess);
  onSuccessRef.current = onSuccess;
  const shipments = shipmentState?.shipments ?? (shipmentState?.response ? [shipmentState.response] : deliveryResponse ? [deliveryResponse] : []);
  const providerShipments = shipments.filter(shipment => shipment.provider === provider && !shipment.cancelled);
  const additionalRequested = additionalRevision !== null;
  const pending = ((shipmentState?.state === 'creating' || shipmentState?.state === 'cancelling') && !(additionalRequested && checkFailed)) ||
    (shipmentState?.state === 'uncertain' && !additionalRequested) || Boolean(shipmentState?.response?.delivery_pending);
  const pendingNegevRef = shipmentState?.response?.delivery_pending ? shipmentState.response.negev_ref : undefined;
  const isCreationBlocked = isChecking || isCancelling || pending ||
    (shipmentBlocked && !shipmentState?.can_additional && !additionalRequested) || (providerShipments.length > 0 && !additionalRequested);

  useEffect(() => { setAdditionalRevision(null); }, [provider]);

  useEffect(() => {
    let cancelled = false;
    // Refreshing status must keep previously confirmed labels when the network fails.
    if (loadedKey.current !== responseKey) {
      loadedKey.current = responseKey;
      setDeliveryResponse(null);
      setShipmentState(null);
    }
    setAdditionalRevision(null);
    setCheckFailed(false);
    setShipmentBlocked(false);
    setShipmentMessage("");
    setIsChecking(checkEnabled);
    if (!checkEnabled) return;
    try {
      const saved = JSON.parse(sessionStorage.getItem(responseKey) || "null");
      if (isValidDeliveryTaskResponse(saved)) {
        setDeliveryResponse(saved);
      }
    } catch { /* An unavailable/corrupt browser cache must not break loading. */ }
    void getShipmentState(String(orderId), userId).then((state) => {
      if (cancelled) return;
      setShipmentState(state);
      setShipmentBlocked(state.blocked);
      const statusUnavailable = state.shipments?.some(shipment => shipment.status_checked === false);
      const allCancelled = Boolean(state.shipments?.length && state.shipments.every(shipment => shipment.cancelled));
      setShipmentMessage(state.state === 'created' && !state.response?.delivery_pending && !state.error_code && !statusUnavailable && !allCancelled ? '' : state.message);
      if (isValidDeliveryTaskResponse(state.response)) {
        setDeliveryResponse(state.response);
        try { sessionStorage.setItem(responseKey, JSON.stringify(state.response)); } catch { /* Optional cache. */ }
        if (!state.response.cancelled && !state.response.delivery_pending) void onSuccessRef.current(false);
      } else {
        setDeliveryResponse(null);
        try { sessionStorage.removeItem(responseKey); } catch { /* Optional cache. */ }
      }
    }).catch((error) => {
      if (!cancelled) {
        setCheckFailed(true);
        setShipmentBlocked(true);
        setShipmentMessage(error instanceof Error ? error.message : "לא ניתן לבדוק את מצב המשלוח. נסו לבדוק שוב.");
      }
    }).finally(() => { if (!cancelled) setIsChecking(false); });
    return () => { cancelled = true; };
  }, [responseKey, orderId, userId, checkEnabled, checkVersion]);

  useEffect(() => {
    if (!pendingNegevRef || !orderId || !userId) return;
    let closed = false;
    let timer: ReturnType<typeof setTimeout>;
    let attempts = 0;
    const poll = async () => {
      try {
        const state = await getShipmentState(String(orderId), userId);
        if (closed) return;
        const response = state.response;
        if (response?.negev_ref === pendingNegevRef) {
          setShipmentState(state);
          setShipmentBlocked(state.blocked);
          setShipmentMessage(response.delivery_pending || !response.print_label ? state.message : '');
          if (!response.delivery_pending) {
            setDeliveryResponse(response);
            if (response.print_label && !response.cancelled) {
              try { sessionStorage.setItem(responseKey, JSON.stringify(response)); } catch { /* Optional cache. */ }
              toast.success('מדבקת נגב מוכנה להדפסה.');
              void onSuccessRef.current(false);
            }
            return;
          }
        }
      } catch { /* A status read can be retried. The acknowledged shipment remains locked. */ }
      if (!closed) timer = setTimeout(poll, ++attempts < 10 ? 2500 : 60_000);
    };
    timer = setTimeout(poll, 2500);
    return () => { closed = true; clearTimeout(timer); };
  }, [pendingNegevRef, orderId, userId, responseKey]);

  const createDeliveryTask = async (packNum: string = "1", deliveryType: string, roundtrip = false) => {
    if (creatingRef.current || isCreationBlocked) return;
    if (!order) {
      toast.error("לא נבחרה הזמנה");
      return;
    }

    // Find selected integration
    const selectedIntegration = activeIntegrations.find(
      (integration) => integration.provider === provider
    );

    if (!selectedIntegration) {
      toast.error("מפתח API חסר");
      return;
    }
    
    const keys = getKeysByProgramType(selectedIntegration);
    
    // Will skip look for keys if UPS
    const isUpsDelivery = selectedIntegration.programType === DeliveryProgramType.UPS;
    if (!isUpsDelivery && !selectedIntegration.serverManaged && !keys) {
      toast.error(`${selectedIntegration.name} - מפתח API חסר`);
      return;
    }

    creatingRef.current = true;
    setIsCreating(true);

    // Reserve a tab during the user's click; browsers block tabs opened after the API reply.
    const sentCity = getDeliveryCity(order);
    const signedLabelUrl = getReprintLabelUrl(order.s3_label_url, order.id, provider, sentCity);
    let labelTab: Window | null = null;
    try {
      if (signedLabelUrl || selectedIntegration.serverManaged) labelTab = window.open("about:blank", "_blank");
    } catch {
      // The shipment can still be created and printed from the manual button.
    }
    if (labelTab) {
      try {
        labelTab.opener = null;
        labelTab.document.title = "מכין מדבקת משלוח";
        labelTab.document.body.dir = "rtl";
        labelTab.document.body.textContent = "מקים את המשלוח ומכין מדבקה…";
      } catch {
        // The tab is still available for navigation when the delivery returns.
      }
    }

    try {
      const requestedAt = new Date().toISOString();
      const response = await createDelivery({
        userId,
        order,
        provider,
        keys,
        packNum,
        deliveryType,
        requestedAt,
        additionalShipmentRevision: additionalRevision || (shipmentState?.state === 'created' ? shipmentState.revision : undefined),
        roundtrip,
      });

      const result: DeliveryTaskResponse = {
        print_label: response.print_label, control_panel_link: response.control_panel_link,
        provider: response.provider || provider, track_number: response.track_number,
        id: response.id, task_id: response.task_id, public_id: response.public_id,
        barcode: response.barcode, DeliveryNumber: response.DeliveryNumber, package_count: packNum,
        negev_ref: response.negev_ref, negev_custom_label: response.negev_custom_label,
        delivery_pending: response.delivery_pending, negev_status: response.negev_status,
      };

      setDeliveryResponse(result);
      setAdditionalRevision(null);
      // A new confirmation must be read from the server before another intentional send.
      setShipmentState((previous) => ({ state: 'created', blocked: true, message: '', response: result,
        shipments: [...(previous?.shipments ?? []), result] }));
      setShipmentBlocked(true);
      setShipmentMessage(result.delivery_pending ? 'המשלוח נקלט בנגב. המדבקה בהכנה.' : '');
      // Keep the confirmed carrier result across refreshes. This contains no
      // API keys and is scoped to user, store, order and carrier.
      try { sessionStorage.setItem(responseKey, JSON.stringify(result)); } catch { /* Printing still works. */ }
      if (result.delivery_pending) {
        labelTab?.close();
        await persistCourierMetaToOrder(order, provider, result, requestedAt);
        return;
      }
      toast.success(successMessages.deliveryCreated);

      let labelOpened = false;
      if (signedLabelUrl || result.negev_ref) {
        const printUrl = getShipmentLabelUrl(
          order.s3_label_url, order.id, provider, result, packNum, sentCity
        ) ?? (result.negev_ref && result.print_label ? result.print_label : null);
        if (!printUrl) {
          labelTab?.close();
          toast.error("המשלוח הוקם, אך לא התקבל מספר תקין למדבקה. אין להקים משלוח נוסף.");
        } else if (!labelTab || labelTab.closed) {
          toast.error("המשלוח הוקם. הדפדפן חסם את המדבקה; לחצו על הדפסת מדבקה.");
        } else {
          try {
            labelTab.location.replace(printUrl);
            labelOpened = true;
          } catch {
            labelTab.close();
            toast.error("המשלוח הוקם. לא ניתן לפתוח את המדבקה אוטומטית; לחצו על הדפסת מדבקה.");
          }
        }
      }

      // Mark the courier on the order (and the LionWheel identifiers for Mahir Li / ZipGo); best-effort, never blocks.
      await persistCourierMetaToOrder(order, provider, result, requestedAt);

      await onSuccess(labelOpened);
    } catch (error) {
      labelTab?.close();
      setAdditionalRevision(null);
      if (error instanceof OrderChangedError) {
        // Nothing was sent to the courier, so the button stays open for the second press.
        onChanged(error.fresh);
      } else if (error instanceof ShipmentBlockedError) {
        setShipmentState(error.shipment);
        setShipmentBlocked(error.shipment.blocked);
        setShipmentMessage(error.message);
        if (isValidDeliveryTaskResponse(error.shipment.response)) {
          setDeliveryResponse(error.shipment.response);
          try { sessionStorage.setItem(responseKey, JSON.stringify(error.shipment.response)); } catch { /* Optional cache. */ }
          if (!error.shipment.response.cancelled && !error.shipment.response.delivery_pending) await onSuccess(false);
        } else {
          setDeliveryResponse(null);
          try { sessionStorage.removeItem(responseKey); } catch { /* Optional cache. */ }
        }
      } else {
        // A lost HTTP response is not proof that the carrier rejected the task.
        setShipmentBlocked(true);
        setShipmentMessage("לא התקבל אישור סופי. יש לבדוק את מצב המשלוח לפני ניסיון נוסף.");
        setCheckVersion(version => version + 1);
      }
      showErrorToast(error);
    } finally {
      creatingRef.current = false;
      setIsCreating(false);
    }
  };

  const clearDeliveryResponse = () => {
    setDeliveryResponse(null);
    try { sessionStorage.removeItem(responseKey); } catch { /* Optional browser cache. */ }
  };

  const cancelShipment = async (shipment: DeliveryTaskResponse): Promise<boolean> => {
    if (creatingRef.current || isChecking || !orderId || !shipmentState?.revision) return false;
    creatingRef.current = true;
    setIsCancelling(true);
    setShipmentMessage('');
    setAdditionalRevision(null);
    try {
      const state = await cancelDeliveryShipment(String(orderId), userId, shipment, shipmentState.revision);
      setShipmentState(state);
      setShipmentBlocked(state.blocked);
      setDeliveryResponse(state.response);
      try { sessionStorage.removeItem(responseKey); } catch { /* Optional cache. */ }
      const cancelled = state.shipments?.some(item => item.provider === shipment.provider &&
        String(item.track_number) === String(shipment.track_number) && item.cancelled);
      if (!cancelled) throw new Error('מצב המשלוח השתנה. יש לבדוק שוב את אישור הביטול.');
      toast.success('המשלוח בוטל. לא הופק משלוח נוסף.');
      return true;
    } catch (error) {
      if (error instanceof ShipmentBlockedError) {
        setShipmentState(error.shipment);
        setShipmentBlocked(error.shipment.blocked);
      }
      setShipmentMessage(error instanceof Error ? error.message : 'לא התקבל אישור ביטול. יש לבדוק מצב משלוח.');
      showErrorToast(error);
      setCheckVersion(version => version + 1);
      return false;
    } finally {
      creatingRef.current = false;
      setIsCancelling(false);
    }
  };

  return {
    isCreating,
    isCancelling,
    isCreationBlocked,
    isChecking,
    shipmentMessage,
    checkShipment: () => { if (!creatingRef.current) { setIsChecking(true); setCheckVersion((version) => version + 1); } },
    createDelivery: createDeliveryTask,
    deliveryResponse: additionalRequested || isChecking ? null : [...providerShipments].reverse().find(shipment => !shipment.delivery_pending && isValidDeliveryTaskResponse(shipment)) ?? null,
    previousShipments: shipments,
    shipmentState,
    canRequestAdditional: !isChecking && !isCreating && !isCancelling && !pendingNegevRef && Boolean((shipmentState?.can_additional && shipmentState.revision) || (checkFailed && shipmentState?.can_additional !== false)),
    isAdditional: additionalRequested,
    requestAdditional: () => {
      if (!creatingRef.current && !isChecking && !pendingNegevRef && ((shipmentState?.can_additional && shipmentState.revision) || (checkFailed && shipmentState?.can_additional !== false))) {
        setAdditionalRevision(shipmentState?.revision ?? '');
      }
    },
    cancelAdditional: () => { if (!creatingRef.current) setAdditionalRevision(null); },
    cancelShipment,
    clearDeliveryResponse,
  };
};
