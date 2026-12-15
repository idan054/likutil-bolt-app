import React from 'react';
import { PackagePlus } from 'lucide-react';
import { ProductImage } from './ProductImage';
import { QuantityBadge } from '../../ui/QuantityBadge';
import { translations } from '../../../config/translations';
import type { OrderItemAddon } from '../../../utils/orderItemAddons';

interface OrderItemAddonCardProps {
  addon: OrderItemAddon;
  productName: string;
}

/** An add-on bought with the product: it has no line of its own in the order, so it gets a card that cannot be missed. */
export const OrderItemAddonCard: React.FC<OrderItemAddonCardProps> = ({ addon, productName }) => (
  <div className="mr-6 flex items-center justify-between gap-3 rounded-lg border-2 border-amber-300 bg-amber-50 p-2" dir="rtl">
    <div className="flex min-w-0 flex-1 items-center gap-4">
      <ProductImage src={addon.image} alt={addon.name} />
      <div className="min-w-0">
        <div className="flex items-center gap-1 text-sm font-semibold text-amber-800">
          <PackagePlus size={16} className="shrink-0" />
          {translations.picking.addon}
        </div>
        <div className="font-medium text-gray-900">{addon.name}</div>
        <div className="text-sm text-gray-500">{translations.picking.addonOf} {productName}</div>
      </div>
    </div>
    <div className="flex shrink-0 flex-col items-end gap-1 whitespace-nowrap">
      <QuantityBadge quantity={addon.quantity} />
      <span className="text-sm text-gray-600">₪{addon.unitPrice * addon.quantity}</span>
    </div>
  </div>
);
