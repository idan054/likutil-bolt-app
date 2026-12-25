import React, { useState, useMemo, useEffect, useCallback, useRef } from "react";
import { OrderSearch } from "../OrderSearch";
import { ProcessingOrdersCounter } from "./ProcessingOrdersCounter";
import { StatusFilter } from "./StatusFilter";
import { useSettings } from "../../hooks/useSettings";
import { OrdersList } from "./OrdersList";
import { SuperOrderModal } from "../superOrder/SuperOrderModal";
import { WavePickingModal } from "../superOrder/WavePickingModal";
import { LoadingState } from "./states/LoadingState";
import { EmptyState } from "./states/EmptyState";
import { useAppState } from "../../hooks/useAppState";
import { useSuperOrder } from "../../hooks/useSuperOrder";
import { useOrderSelection } from "./hooks/useOrderSelection";
import { useVisitedOrders } from "../../hooks/useVisitedOrders";
import { AppInfoStatus } from "../ui/AppInfoStatus";
import { OrderDetails } from "../OrderDetails";
import type { OrderDetails as OrderData, OrderSummary } from "../../types/order";
import { AnimatePresence, motion } from "framer-motion";
import { analytics } from "../../services/analytics";
import { isPickingStatus } from "../../services/orders/eligibility";
import { getOrderById } from "../../services/orders/orders.service";
import { getPickingRoute } from "../../config/pickingRoutes";
import { getRecentPickupState, isPickupRouteMissing } from "../../services/pickup/pickup.service";
import { isQuietTime, queueMark, QUIET_CHECK_MS, shouldReadQueue } from "../../utils/queueWatch";
import { lastTouchAt } from "../../utils/activity";


export const OrdersDashboard: React.FC = () => {
  const { orderStatuses , user, settings} = useSettings();
  
  // Every page load starts with the platform's orders awaiting handling.
  const processingStatus = settings?.authType === "shopify" ? "pending" : "processing";
  const [selectedStatus, setSelectedStatus] = useState<string | null>(() => processingStatus);
  const { orders, orderPage, isLoading, isRefetching, ordersError, setOrders, refetchOrders, cancelOrdersRefresh } = useAppState(selectedStatus);

  // Keep legacy order-service callers aligned with this tab's current filter.
  useEffect(() => {
    localStorage.setItem('selectedOrderStatus', JSON.stringify(selectedStatus));
  }, [selectedStatus]);




  const orderScope = JSON.stringify([user?.uid, settings?.authType, settings?.storeUrl, settings?.myShopifyUrl]);
  const { selectedOrder, selectedOrderId, handleOrderSelect, handleReset, handleSearchOrder } = useOrderSelection(orders, setOrders, orderScope);
  const selectionIdentity = `${orderScope}:${selectedOrderId}`;
  const currentSelection = useRef(selectionIdentity);
  currentSelection.current = selectionIdentity;
  useEffect(() => {
    currentSelection.current = selectionIdentity;
    return () => { currentSelection.current = ""; };
  }, [selectionIdentity]);
  const openAdditionParent = async () => {
    const parentId = selectedOrder?.s3_addition?.parent_id;
    if (!parentId) return;
    const parent = await getOrderById(String(parentId), true, true);
    if (currentSelection.current === selectionIdentity) handleSearchOrder(parent);
  };
  // אחרי פיצול: אותה הזמנה נטענת מחדש (בלי השורות שעברו), והרשימה מתרעננת.
  const reloadSelectedOrder = async () => {
    const id = selectedOrder?.id;
    if (!id) return;
    const fresh = await getOrderById(String(id), true);
    if (currentSelection.current === selectionIdentity) handleSearchOrder(fresh);
    void refetchOrders(true);
  };
  const { markAsCompleted, isCompleted } = useVisitedOrders();
  const {
    generateSuperOrder,
    items: superOrderItems,
    clearSuperOrder,
    isLoading: isGeneratingSuperOrder,
  } = useSuperOrder();

  // A store with a mapped warehouse and a picking cart picks in waves, one cart of orders per walk.
  const pickingRoute = useMemo(() => getPickingRoute(settings), [settings]);
  const cartRoute = pickingRoute?.cart?.length ? (pickingRoute as typeof pickingRoute & { cart: NonNullable<typeof pickingRoute.cart> }) : undefined;
  const [waveOrders, setWaveOrders] = useState<OrderSummary[] | null>(null);
  const startSuperOrder = useCallback((list: OrderSummary[]) => {
    if (!cartRoute) return generateSuperOrder(list);
    setWaveOrders(list.filter(order => !isCompleted(order.id.toString()) && isPickingStatus(order.status)));
  }, [cartRoute, generateSuperOrder, isCompleted]);

  // Poll only the list view: replacing an open order could discard a draft or
  // close a shipment/printing flow. Returning to the list always refreshes it.
  // Every 30 seconds the screen asks the site one short question, "did this queue change?", and reads
  // the whole queue only when it did (see utils/queueWatch).
  const isWooStore = settings?.authType !== "shopify";
  const noQueueMarks = useRef("");
  useEffect(() => {
    if (selectedOrderId) {
      cancelOrdersRefresh();
      return;
    }
    let stopped = false;
    let seen: string | null = null;
    let lastFullAt = 0;
    let lastCheckAt = Date.now();
    const canRead = () => !stopped && document.visibilityState === "visible" && navigator.onLine;
    const check = async () => {
      if (!canRead()) return;
      lastCheckAt = Date.now();
      let mark: string | null = null;
      if (isWooStore && noQueueMarks.current !== orderScope) {
        try {
          mark = queueMark((await getRecentPickupState(20_000)).queue, selectedStatus);
        } catch (error) {
          // A site without the route is not asked again; any other failure falls back to a full read.
          if (isPickupRouteMissing(error)) noQueueMarks.current = orderScope;
        }
        if (!canRead()) return;
      }
      if (!shouldReadQueue({ mark, seen, lastFullAt, now: Date.now() })) return;
      seen = mark;
      lastFullAt = Date.now();
      // Join a running read: restarting it on every focus event kept the list empty.
      void refetchOrders("background");
    };
    const refresh = () => { void check(); };
    const timed = () => {
      if (isQuietTime(new Date(), lastTouchAt()) && Date.now() - lastCheckAt < QUIET_CHECK_MS) return;
      refresh();
    };
    // The first touch of a screen that rested overnight refreshes it at once.
    const wake = () => { if (Date.now() - lastCheckAt >= 45_000) refresh(); };
    const interval = window.setInterval(timed, 30_000);
    window.addEventListener("online", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("pointerdown", wake);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      stopped = true;
      window.clearInterval(interval);
      window.removeEventListener("online", refresh);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pointerdown", wake);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [selectedOrderId, selectedStatus, isWooStore, orderScope, refetchOrders, cancelOrdersRefresh]);

  // Handle browser history
  useEffect(() => {
    const handlePopState = (event: PopStateEvent) => {
      if (event.state?.view === "orders-list") {
        handleReset();
        void refetchOrders(true);
      }
    };

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [handleReset, refetchOrders]);

  // Track page view and identify user when component mounts
 useEffect(() => {
  if (settings && user) {

    // THIS WILL PAS EVERYTHING!! include Tokens, passwords & consumer secrets!
    // analytics.identify('A', {
    //   ...(settings as Record<string, any>),
    //   ...(user.toJSON() as Record<string, any>)
    // });

    analytics.identify(user.email ?? user.uid, ({
      storeUrl: settings.storeUrl,
      authType: settings.authType,
      favicon: settings.favicon,
      myShopifyUrl: settings.myShopifyUrl,
      businessPhone: settings.businessPhone,
      email: user.email,
      uid: user.uid,
    }) as Record<string, any>);
  }

}, []); // Add user to dependency array

  const [isMobileDetailsVisible, setIsMobileDetailsVisible] = useState(false);

  // Update browser history when selecting an order
  useEffect(() => {
    if (selectedOrderId) {
      window.history.pushState(
        { view: "order-details" },
        "",
        `?order=${selectedOrderId}`
      );
      setIsMobileDetailsVisible(true);
    }
  }, [selectedOrderId]);

  const handleBackToList = useCallback((refresh = true) => {
    window.history.pushState({ view: "orders-list" }, "", "/");
    handleReset();
    setIsMobileDetailsVisible(false);
    if (refresh) void refetchOrders(true);
  }, [handleReset, refetchOrders]);

  // Calculate completed orders count
  const completedOrdersCount = useMemo(() => {
    return orders.filter((order) => isCompleted(order.id.toString())).length;
  }, [orders, isCompleted]);

  const handleOrderComplete = (updatedOrder: OrderData) => {
    markAsCompleted(String(updatedOrder.id));
    setOrders((current) => current.map((order) =>
      order.id === updatedOrder.id ? updatedOrder : order
    ));
  };

  const handleOrderSelection = (orderId: string) => {
      if(orderId === selectedOrderId) {
      handleBackToList();
      return;
    } 

    handleOrderSelect(orderId);
  };

  const handleSearchOrdered = (order: OrderData) => {
    handleSearchOrder(order);
  };


  const handleSelectedStatus = (status: string | null) => {
    // Update legacy callers immediately; reloading still starts with processing.
    localStorage.setItem('selectedOrderStatus', JSON.stringify(status));
    setSelectedStatus(status);
    handleBackToList(status === selectedStatus);

  

    
};


  const renderContent = () => {


    const filteredOrders = selectedStatus
      ? orders.filter(order => order.status === selectedStatus)
      : orders;

 

      

      

    return (
      <div className="max-w-7xl mx-auto">
        {/* On a phone the open order gets the whole screen. */}
        <div className={isMobileDetailsVisible ? 'hidden md:block' : undefined}>
        <ProcessingOrdersCounter
          orders={orders}
          onGenerateSuperOrder={startSuperOrder}
          isGenerating={isGeneratingSuperOrder}
          completedOrdersCount={completedOrdersCount}
          selectedStatus={selectedStatus}
          loadedCount={orderPage.loadedCount}
          totalOrders={orderPage.total}
          isLoading={isLoading || orderPage.status !== selectedStatus}
        />
        </div>
        {ordersError && (
          <div role="alert" className="mb-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
            רשימת ההזמנות לא מעודכנת. {ordersError.message}
            {!selectedOrderId && " ננסה שוב אוטומטית."}
            {" אפשר ללחוץ על רענון ההזמנות או לרענן את העמוד."}
          </div>
        )}
        <div className={`flex flex-col md:flex-row gap-1 ${isMobileDetailsVisible ? "mt-0 md:mt-6" : "mt-6"}`}>
          <div id="orders-sidebar" className={`w-full md:w-1/4 mb-4 md:mb-0 ${isMobileDetailsVisible ? 'hidden md:block' : 'block'}`}>
            <div className="space-y-2 mb-2">
              <OrderSearch onSearch={handleSearchOrdered} onSearchStart={() => handleBackToList(false)}/>
              {settings?.authType === "woo" && orderStatuses.some(s => s.slug === "s3-addition") && <button
                type="button" onClick={() => handleSelectedStatus("s3-addition")}
                className="w-full rounded-lg border-2 border-amber-400 bg-amber-50 p-3 font-bold text-amber-950">
                תוספות — לבדיקת המחסן
              </button>}
              <StatusFilter
                statuses={orderStatuses.filter(({ slug }) => isPickingStatus(slug, settings?.authType))}
                selectedStatus={selectedStatus}
                onStatusChange={handleSelectedStatus}
              />
              <button
                type="button"
                onClick={() => void refetchOrders(true)}
                disabled={isLoading || isRefetching}
                className="w-full rounded-md border bg-white px-3 py-2 text-sm text-blue-700 disabled:opacity-50"
              >
                {isLoading || isRefetching ? "מעדכן הזמנות…" : "רענון ההזמנות"}
              </button>
            </div>
            <OrdersList
              key={`${settings?.storeUrl ?? ''}:${selectedStatus ?? ''}`}
              orders={filteredOrders}
              onSelectOrder={handleOrderSelection}
              isCompleted={isCompleted}
              selectedOrderId={selectedOrderId}
              muteDeliveryBadges={selectedStatus !== processingStatus}
            />
            <AppInfoStatus />
          </div>
          <div id="orders-details" className={`w-full md:w-3/4 ${isMobileDetailsVisible ||  filteredOrders.length === 0 ? 'block' : 'hidden md:block'}`}>
            {selectedOrder ? (
              <OrderDetails
                key={`${orderScope}:${selectedOrder.id}`}
                order={selectedOrder}
                pickingRoute={getPickingRoute(settings)}
                onReset={handleBackToList}
                onComplete={handleOrderComplete}
                onOpenParent={openAdditionParent}
                onReload={reloadSelectedOrder}
                onChanged={handleSearchOrder}
              />
            ) : (
              <div className="flex items-center justify-center min-h-[320px] md:h-[800px] bg-gray-50 rounded-lg border-2 border-dashed border-gray-300 md:mr-5">
                <div className="text-center p-8">

<AnimatePresence mode="wait">
  {isLoading ? (
    <motion.div
      key="loading"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
    >
      <LoadingState />
    </motion.div>
  ) : filteredOrders.length === 0 ? (
    <motion.div
      key="empty"
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -20 }}
      transition={{ duration: 0.3 }}
    >
      {ordersError ? (
        <p className="text-amber-800">לא ניתן לטעון את ההזמנות כרגע. הרשימה תעודכן כשהחיבור יתחדש.</p>
      ) : <EmptyState onRefresh={() => void refetchOrders(true)} />}
    </motion.div>
  ) : (
    <motion.div
      key="default"
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -20 }}
      transition={{ duration: 0.3 }}
    >
      <svg 
        className="mx-auto h-16 w-16 text-gray-400 bg-gray-200 bg-opacity-75 rounded-full p-3" 
        fill="none" 
        viewBox="0 0 24 24" 
        stroke="currentColor" 
        aria-hidden="true"
      >
        <path 
          strokeLinecap="round" 
          strokeLinejoin="round" 
          strokeWidth={2} 
          d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" 
        />
      </svg>
      <h3 className="mt-2 text-xl font-semibold text-gray-900">כאן יופיע פרטי הזמנה | 31.05.26</h3>
      <p className="mt-1 text-sm text-gray-500">בחר הזמנה מהרשימה כדי לצפות בפרטים</p>
    </motion.div>
  )}
</AnimatePresence>

           

                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <>
      {renderContent()}
      {superOrderItems && (
        <SuperOrderModal items={superOrderItems} onClose={clearSuperOrder} />
      )}
      {waveOrders && cartRoute && (
        <WavePickingModal
          orders={waveOrders}
          route={cartRoute}
          storageKey={`likutil:wave:v1:${settings?.storeUrl ?? ""}`}
          onClose={() => setWaveOrders(null)}
          onOpenOrder={orderId => { setWaveOrders(null); handleOrderSelect(String(orderId)); }}
        />
      )}

    </>
  );
};
