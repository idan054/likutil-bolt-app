// Update LineItem interface to include product_data
export interface LineItem {
  id: number;
  name: string;
  sku: string;
  quantity: number;
  price: number;
  total: string;
  product_id: number;
  variation_id?: number;
  tax_class?: string;
  subtotal?: string;
  subtotal_tax?: string;
  total_tax?: string;
  image?: {
    src: string;
    alt: string;
  };
  product_data?: {
    id: number;
    name: string;
    permalink: string;
    sku: string;
    price: number;
    stock_quantity?: number;
    categories?: Array<{
      id?: number;
      name: string;
      slug?: string;
    }>;
  };
  // meta_data?: Array<
  // {
  //   id: number;
  //   key: string;
  //   value: any;
  // }>;

  meta_data?: Array<any>;
  
}

export interface CompanyPrintDocuments {
  type: string;
  quote_id: number;
  company: string;
  delivery_note: {
    exists: boolean;
    number: number | string | null;
    print_url: string;
  };
  invoices: Array<{
    number: number | string;
    print_url: string;
  }>;
  popup: {
    title: string;
    lines: string[];
  };
}

/**
 * The site's routing decision for an order (spider3d-carrier-route.php, field `s3_carrier`).
 * An empty `use` means the site made no decision and the picker chooses as before.
 */
export interface SiteCarrierDecision {
  v?: number;
  /** 'zipgo' | 'mahirli' | 'negev' | '' */
  use?: string;
  fallback?: string;
  service?: string;
  upgrade?: boolean;
  packages?: number;
  /** A short Hebrew line for the picker. */
  line?: string;
  why?: string;
  /** Couriers that do not reach this order's town, by the site's name, with the reason in Hebrew. */
  blocked?: Record<string, string> | unknown[] | null;
}

/** פיצול הזמנה עם פריט שמחכה לספק (mu-plugin באתר: spider3d-backorder-split.php). */
export interface BackorderSplit {
  can_split: boolean;
  waiting: Array<{ item_id: number; name: string; qty: number }>;
  /** item_id → יחידות שעברו להזמנת-הבת; לא מלקטים אותן בהזמנה הזו. */
  moved_qty: Record<string, number>;
  children: Array<{ id: number; number: string; status: string }>;
  parent: { id: number; number: string } | null;
  /** מתי נרכש ומה נאמר ללקוח על המועד, מוכן לתצוגה. ריק כשאין מוצר שמחכה. */
  promise_line: string;
}

export interface OrderSummary {
  s3_split?: BackorderSplit | null;
  s3_addition?: LinkedAddition | null;
  s3_addition_hold?: boolean;
  customer_id: number | null;
  is_vip_member?: boolean;
  id: number;
  order_number: number;
  status: string;
  shipment_created_status?: string;
  total: string;
  line_items: LineItem[];
  billing: {
    first_name: string;
    last_name: string;
    city: string;
  };
  date_created: string;
  date_modified?: string;
  date_completed?: string;
  shipping_lines: Array<{
    method_id?: string;
    method_title: string;
    instance_id?: string | number;
    total?: string;
  }>;
  payment_method?: string;
  payment_method_title?: string;
  s3_print?: CompanyPrintDocuments | null;
  s3_label_url?: string | null;
  s3_carrier?: SiteCarrierDecision | null;
}

export interface LinkedAddition {
  v: 1;
  parent_id: number;
  parent_number: string;
  state: string;
  amount_minor: number;
  decimals: number;
  currency: string;
  can_decide: boolean;
  can_reject?: boolean;
  no_separate_shipping: true;
  cancellation_policy: "manual";
  reason?: string;
}

export interface OrderDetails extends OrderSummary {
  customer_id: number | null;
  customer_note: string;
  billing: {
    first_name: string;
    last_name: string;
    company: string;
    address_1: string;
    address_2: string;
    city: string;
    state: string;
    postcode: string;
    country: string;
    email: string;
    phone: string;
  };
  shipping: {
    first_name: string;
    last_name: string;
    company: string;
    address_1: string;
    address_2: string;
    city: string;
    state: string;
    postcode: string;
    country: string;
    phone: string;
  };
  shipping_lines: Array<{
    method_id: string;
    method_title: string;
    instance_id?: string | number;
    total: string;
  }>;
  shipping_total: string;
  payment_method: string;
  payment_method_title: string;
}

export interface OrderStatus {
  slug: string;
  name: string;
}
