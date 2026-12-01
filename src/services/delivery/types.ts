// Add new type for delivery request params
export interface DeliveryRequestParams {
  userId: string;
  provider: string;
  keys: string;
  additionalShipmentRevision?: string;
  replacementShipmentRevision?: string;
  /** Delivery + pickup from the customer in one task (Mahir Li / ZipGo only). */
  roundtrip?: boolean;
}

// Update existing types
export interface DeliveryTaskRequest {
  pack_num: string;
  id: string;
  number: string;
  date_created: string;
  customer_note: string;
  shipping: {
    first_name: string;
    last_name: string;
    address_1: string;
    address_2: string;
    city: string;
  };
  billing: {
    phone: string;
    email: string;
  };
  business: {
    address: string;
    city: string;
    name: string;
  };
}

export interface DeliveryTaskResponse {

  print_label: string;
  control_panel_link: string;
  provider: string;
  track_number: string;
  package_count?: string;
  cancelled?: boolean;
  can_cancel?: boolean;
  delivered?: boolean;
  status_checked?: boolean;
  error_text?: string;
  negev_ref?: string;
  negev_custom_label?: boolean;
  delivery_pending?: boolean;
  negev_status?: string;
  negev_status_label?: string;
  // Negev's per-shipment tracking page (signed token): status + WhatsApp chat with their support.
  track_url?: string;

  // Mahir Li (Lionwheel) task fields returned by the create-delivery API.
  // Not always typed by the proxy, kept optional so we can persist whatever is present.
  id?: string | number;
  public_id?: string;
  barcode?: string;
  destination_region_str?: string;
  task_id?: string | number;
  DeliveryNumber?: string | number;
}

export interface ShipmentLookupCandidate {
  provider: string;
  company_name?: string;
  track_number: string;
  carrier_status: string;
  destination: string;
  order_reference: string;
  control_panel_link: string;
}

export interface ShipmentState {
  revision?: string;
  can_additional?: boolean;
  can_replace?: boolean;
  shipments?: DeliveryTaskResponse[];
  state: 'none' | 'creating' | 'uncertain' | 'created' | 'rejected' | 'cancelling';
  blocked: boolean;
  message: string;
  error_code?: string | null;
  negev_external_ref?: string | null;
  lookup_completed?: boolean;
  lookup_checked_at?: string;
  related_shipments?: ShipmentLookupCandidate[];
  response: DeliveryTaskResponse | null;
}
