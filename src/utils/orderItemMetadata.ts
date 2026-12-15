export interface DisplayMetadata {
  label: string;
  value: string;
  /** A structure Likutil does not know how to read: shown, flagged, never swallowed. */
  needsCheck?: true;
}

const MAX_STRUCTURED_PARTS = 8;

/** The words inside a structure a plugin left on the line, instead of "[object Object]". */
const structuredText = (rawValue: object) => {
  const parts: string[] = [];
  const walk = (value: unknown) => {
    if (parts.length >= MAX_STRUCTURED_PARTS || value === null || value === undefined) return;
    if (Array.isArray(value)) return value.forEach(walk);
    if (typeof value === "object") return Object.values(value as Record<string, unknown>).forEach(walk);
    const text = String(value).trim();
    if (text && !parts.includes(text)) parts.push(text);
  };
  walk(rawValue);
  return parts.join(" · ");
};

const formatDealExpiry = (value: string) => {
  const match = value.match(
    /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::\d{2})?$/
  );
  return match
    ? `${match[3]}.${match[2]}.${match[1]} בשעה ${match[4]}:${match[5]}`
    : value;
};

export const getOrderItemMetadataDisplay = (
  key: string,
  rawValue: unknown
): DisplayMetadata | null => {
  const trimmedKey = key.trim();
  const machineKey = trimmedKey.replace(/^_+|_+$/g, "");
  const structured = rawValue !== null && typeof rawValue === "object";
  const value = structured ? structuredText(rawValue) : String(rawValue ?? "");

  switch (machineKey) {
    case "s3d_daily_deal_purchase":
      return {
        label: "רכישה במבצע יומי",
        value: ["1", "true", "yes"].includes(value.toLowerCase())
          ? "כן"
          : ["0", "false", "no"].includes(value.toLowerCase())
            ? "לא"
            : value,
      };
    case "s3d_daily_deal_price": {
      const amount = Number(value);
      return {
        label: "מחיר המבצע",
        value:
          value.trim() !== "" && Number.isFinite(amount)
            ? new Intl.NumberFormat("he-IL", {
                style: "currency",
                currency: "ILS",
                maximumFractionDigits: 2,
              }).format(amount)
            : value,
      };
    }
    case "s3d_daily_deal_expires_at":
      return { label: "תוקף המבצע עד", value: formatDealExpiry(value) };
    case "s3d_daily_deal_product_id":
      // The item itself is already named in the card.
      return null;
    default:
      // WooCommerce and Shopify use a leading underscore for internal metadata.
      if (trimmedKey.startsWith("_")) return null;
      return structured
        ? { label: trimmedKey, value: value || "מידע מובנה", needsCheck: true }
        : { label: trimmedKey, value };
  }
};
