import { useState } from 'react';
import { toast } from 'react-hot-toast';
import { updateOrderStatus } from '../services/orders/orders.service';
import { showErrorToast } from '../utils/error';
import { successMessages } from '../config/messages/success';
import { OrderChangedError } from '../services/orders/changedOrder';
import type { OrderDetails } from '../types/order';

interface UseOrderCompletionProps {
  order: OrderDetails;
  onSuccess: (order: OrderDetails) => void;
  onChanged: (fresh: OrderDetails) => void;
}

export const useOrderCompletion = ({ order, onSuccess, onChanged }: UseOrderCompletionProps) => {
  const orderId = order.id;
  const [isCompleting, setIsCompleting] = useState(false);

  // extraBody carries a store-side marker, e.g. s3_picked_at_warehouse for a warehouse handover.
  const completeOrder = async (extraBody?: Record<string, unknown>) => {
    console.log('[useOrderCompletion] Starting order completion:', { orderId });
    setIsCompleting(true);

    try {
      const updatedOrder = await updateOrderStatus(orderId.toString(), 'completed', undefined, undefined, extraBody, order);
      console.log('[useOrderCompletion] Order completed successfully:', updatedOrder);
      
      toast.success(successMessages.orderCompleted);
      // toast.success(successMessages.smsNotification);
      onSuccess(updatedOrder);
    } catch (error) {
      console.error('[useOrderCompletion] Failed to complete order:', error);
      if (error instanceof OrderChangedError) onChanged(error.fresh);
      showErrorToast(error);
    } finally {
      setIsCompleting(false);
    }
  };

  return {
    isCompleting,
    completeOrder,
  };
};
