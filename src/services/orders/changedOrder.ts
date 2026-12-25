import type { OrderDetails } from "../../types/order";

/**
 * What goes into the parcel and where it goes. A customer can change these on the shop's site at any moment until the
 * parcel leaves, while an open order keeps the copy it was opened with.
 */
export const parcelMark = ({ shipping, billing, customer_note, shipping_lines, line_items }: OrderDetails): string => {
  const contact = (side?: Partial<OrderDetails["shipping"]>) =>
    [side?.first_name, side?.last_name, side?.address_1, side?.address_2, side?.city, side?.phone].map((value) => (value ?? "").trim());
  return JSON.stringify([
    contact(shipping),
    contact(billing),
    (customer_note ?? "").trim(),
    (shipping_lines ?? []).map((line) => [line.method_id ?? "", String(line.instance_id ?? "")]),
    (line_items ?? []).map((item) => [item.id, item.product_id, item.variation_id ?? 0, item.quantity]),
  ]);
};

/** Nothing was sent or saved. `fresh` is the order as it is now, for the screen to show. */
export class OrderChangedError extends Error {
  constructor(readonly fresh: OrderDetails) {
    super("הלקוח עדכן את ההזמנה לפני רגע. הפרטים על המסך עודכנו, יש לבדוק אותם וללחוץ שוב.");
    this.name = "OrderChangedError";
  }
}

export const assertSameParcel = (seen: OrderDetails, fresh: OrderDetails): void => {
  if (parcelMark(seen) !== parcelMark(fresh)) throw new OrderChangedError(fresh);
};
