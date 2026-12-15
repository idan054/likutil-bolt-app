import type { OrderSummary } from '../../types/order';
import type { SuperOrderItem } from '../../types/superOrder';
import { getOrderItemAddons } from '../orderItemAddons';

export const aggregateOrderItems = (orders: OrderSummary[]): SuperOrderItem[] => {
  const itemsMap = new Map<string, SuperOrderItem>();

  orders.forEach(order => {
    order.line_items.forEach(item => {
      const key = `${item.product_id}`;
      const existing = itemsMap.get(key);

      if (existing) {
        existing.quantity += item.quantity;
        if (!existing.orderIds.includes(order.order_number ?? order.id)) {
          existing.orderIds.push(order.order_number ?? order.id);
        }
      } else {
        // Extract slug from permalink
        const slug = item.permalink?.split('/').filter(Boolean).pop() || '';
        
        itemsMap.set(key, {
          id: key,
          sku: item.sku || '',
          name: item.name,
          quantity: item.quantity,
          image: item.image?.src || item?.image,
          orderIds: [order.order_number ?? order.id],
          slug: slug,
          productId: item.product_id,
        });
      }

      // Add-ons bought inside the product's line are collected like any other item.
      getOrderItemAddons(item).forEach(addon => {
        const orderRef = order.order_number ?? order.id;
        const existingAddon = itemsMap.get(addon.key);
        if (existingAddon) {
          existingAddon.quantity += addon.quantity;
          if (!existingAddon.orderIds.includes(orderRef)) existingAddon.orderIds.push(orderRef);
        } else {
          itemsMap.set(addon.key, {
            id: addon.key,
            sku: '',
            name: `תוספת: ${addon.name}`,
            quantity: addon.quantity,
            image: addon.image,
            orderIds: [orderRef],
            slug: '',
            productId: 0,
          });
        }
      });
    });
  });

  return Array.from(itemsMap.values()).sort((a, b) => a.sku.localeCompare(b.sku));
};