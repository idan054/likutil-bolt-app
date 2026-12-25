import type { UserSettings } from "../types/settings";
import type { PickingRoute } from "../utils/pickingRoute";

// The layout uses relative shelf depths. The three main aisles meet at their front and rear
// crossings. G24 marks the upper G area near Y, and H308 and Y221 are nearby within that area.
const rearDepth = 28;
const abLastPosition = 31;
const cxLastPosition = 27;
const yAccessInG = 24;

const spider3dRoute: PickingRoute = {
  // One cart: compartment 1 holds 18 spools, 2 and 3 hold 12, 4 and 5 hold 10 (a spool = 1 kg).
  // 6 and 7 are small baskets for an order of one or two items, two spools at most, used when the picker asks for 6 or 7 orders.
  cart: [
    { number: 1, capacityKg: 18 },
    { number: 2, capacityKg: 12 },
    { number: 3, capacityKg: 12 },
    { number: 4, capacityKg: 10 },
    { number: 5, capacityKg: 10 },
    { number: 6, capacityKg: 2, maxItems: 2 },
    { number: 7, capacityKg: 2, maxItems: 2 },
  ],
  smallPartCode: /^(?:EE|AA|E|R|Q)-?\d/i,
  checkUrl: "https://www.spider3d.co.il/snap/?pick=",
  skuSeparator: /[\s/,+-]+/,
  locationPattern: /^(?<code>(?<face>[A-Z]?)(?<level>[1-9])(?<position>\d{2}))\.?$/i,
  // Opposing faces share the same position numbers in a segment.
  segments: [
    { faces: ["G"] },
    { faces: ["A", "B"], descending: true },
    { faces: ["C", "X"] },
    { faces: ["H"] },
    { faces: ["Y"], overflow: true },
  ],
  layout: {
    station: "front",
    preferredAisle: "A/B",
    walkways: [
      {
        from: "front", to: "rear", length: rearDepth, aisle: "A/B",
        shelves: [{ faces: ["A", "B"], firstPosition: 1, lastPosition: abLastPosition,
          firstDistance: rearDepth / abLastPosition, lastDistance: rearDepth }],
      },
      {
        from: "front", to: "upper-g", length: yAccessInG, aisle: "G",
        shelves: [{ faces: ["G"], firstPosition: 1, lastPosition: yAccessInG - 1,
          firstDistance: 1, lastDistance: yAccessInG - 1 }],
      },
      {
        from: "upper-g", to: "rear", length: rearDepth - yAccessInG, aisle: "G",
        shelves: [{ faces: ["G"], firstPosition: yAccessInG, lastPosition: rearDepth,
          firstDistance: 0, lastDistance: rearDepth - yAccessInG }],
      },
      {
        from: "front", to: "rear", length: rearDepth, aisle: "C/X",
        shelves: [{ faces: ["C", "X"], firstPosition: 1, lastPosition: cxLastPosition,
          firstDistance: rearDepth / cxLastPosition, lastDistance: rearDepth }],
      },
      {
        from: "h-low", to: "upper-g", length: 8, aisle: "H",
        shelves: [{ faces: ["H"], firstPosition: 0, lastPosition: 8, firstDistance: 0, lastDistance: 8 }],
      },
      {
        from: "y-low", to: "upper-g", length: 20, aisle: "Y",
        shelves: [{ faces: ["Y"], firstPosition: 1, lastPosition: 21, firstDistance: 0, lastDistance: 20 }],
      },
      {
        from: "upper-g", to: "y-high", length: 1, aisle: "Y",
        shelves: [{ faces: ["Y"], firstPosition: 22, lastPosition: 22, firstDistance: 1, lastDistance: 1 }],
      },
    ],
  },
};

const routesByStore = new Map<string, PickingRoute>([
  ["woo:spider3d.co.il", spider3dRoute],
  ["woo:www.spider3d.co.il", spider3dRoute],
]);

export const getPickingRoute = (settings?: Pick<UserSettings, "authType" | "storeUrl"> | null) => {
  if (!settings?.authType || typeof settings.storeUrl !== "string") return undefined;

  const store = settings.storeUrl.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/+$/, "");
  return routesByStore.get(`${settings.authType.toLowerCase()}:${store}`);
};
