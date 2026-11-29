import { useState, useEffect, useCallback, useRef } from "react";
import { useAuthState } from "react-firebase-hooks/auth";
import { auth } from "../config/firebase";
import { useProcessingOrders } from "./useProcessingOrders";
import { toast } from "react-hot-toast";
import { UserSettings } from "../types/settings";
import { useSettings } from "./useSettings";
import { OrderSummary, OrderDetails } from "../types/order";
import { resetUserOneTimeToken } from "../services/auth/woo-auth";

/** `withOrders` false: the caller needs no order list, so no order request is sent. */
export const useAppState = (orderStatus?: string | null, withOrders = true) => {
  const [user, loading] = useAuthState(auth);
  const {
    settings,
    isLoading: isLoadingSettings,
    updateSettings,
  } = useSettings();

  const {
    orders,
    setOrders,
    orderPage,
    applyOrderPage,
    isLoading: isLoadingOrders,
    isRefetching,
    error: ordersError,
    refetch: refetchOrders,
    cancelRefresh: cancelOrdersRefresh,
  } = useProcessingOrders(orderStatus, withOrders);

  const [isInitialized, setIsInitialized] = useState(false);
  const initialFetchRef = useRef(false);

  // useProcessingOrders loads the list itself once settings exist; a second call here
  // used to start a duplicate read of the whole queue.
  useEffect(() => {
    if (!loading) {
      if (withOrders && user && settings && !initialFetchRef.current) {
        initialFetchRef.current = true;
        resetUserOneTimeToken(user.uid);
      }
      setIsInitialized(true);
    }
  }, [user, loading, settings, withOrders]);

  const handleSettingsSave = useCallback(
    async (formData: UserSettings) => {
      const toastId = "settings-save";
      toast.loading("שומר הגדרות...", { id: toastId });

      try {
        const success = await updateSettings(formData);
        if (success) {
          toast.success("ההגדרות נשמרו בהצלחה", { id: toastId });
          // Intentional refetch after settings update
          await refetchOrders();
          return true;
        }
        toast.error("שגיאה בשמירת ההגדרות", { id: toastId });
        return false;
      } catch (error) {
        console.error("[useAppState] Failed to save settings:", error);
        toast.error("שגיאה בשמירת ההגדרות", { id: toastId });
        return false;
      }
    },
    [updateSettings, refetchOrders]
  );

  const cleanOrders = useCallback(() => {
  setOrders([orders[0]])
  }, [orders]);

  return {
    isInitialized,
    hasSettings: !!settings,
    isLoading: loading || isLoadingSettings || isLoadingOrders,
    isRefetching,
    ordersError,
    orders,
    setOrders,
    orderPage,
    applyOrderPage,
    refetchOrders,
    cancelOrdersRefresh,
    handleSettingsSave,
    cleanOrders,
  };
};
