import { useState } from 'react';
import { toast } from 'react-hot-toast';
import { updateOrderStatus } from '../services/orders/orders.service';
import { showErrorToast } from '../utils/error';
import { successMessages } from '../config/messages/success';
import type { OrderDetails } from '../types/order';

interface UseOrderCompletionProps {
  orderId: number;
  onSuccess: (order: OrderDetails) => void;
}

export const useOrderCompletion = ({ orderId, onSuccess }: UseOrderCompletionProps) => {
  const [isCompleting, setIsCompleting] = useState(false);

  // extraBody carries a store-side marker, e.g. s3_picked_at_warehouse for a warehouse handover.
  const completeOrder = async (extraBody?: Record<string, unknown>) => {
    console.log('[useOrderCompletion] Starting order completion:', { orderId });
    setIsCompleting(true);

    try {
      const updatedOrder = await updateOrderStatus(orderId.toString(), 'completed', undefined, undefined, extraBody);
      console.log('[useOrderCompletion] Order completed successfully:', updatedOrder);
      
      toast.success(successMessages.orderCompleted);
      // toast.success(successMessages.smsNotification);
      onSuccess(updatedOrder);
    } catch (error) {
      console.error('[useOrderCompletion] Failed to complete order:', error);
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
