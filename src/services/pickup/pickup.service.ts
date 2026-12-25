import { apiClient } from "../api/client";
import { getApiConfig } from "../api/config";
import { ApiError } from "../api/types";
import { isPickupState, type PickupCarrier, type PickupMode, type PickupState } from "../../utils/pickupSignal";

const PICKUP_PATH = "/s3/pickup";

let lastRead: { baseUrl?: string; at: number; state: PickupState } | null = null;
let running: { baseUrl?: string; read: Promise<PickupState> } | null = null;

/** Every answer of the route, to a read or to a press, is the newest state there is. */
const readState = (response: unknown): PickupState => {
  if (!isPickupState(response)) throw new Error("מצב האיסוף שהתקבל מהחנות אינו תקין.");
  lastRead = { baseUrl: getApiConfig()?.baseUrl, at: Date.now(), state: response };
  return response;
};

export const getPickupState = async (signal?: AbortSignal): Promise<PickupState> =>
  readState(await apiClient<unknown>({ method: "GET", path: PICKUP_PATH, signal, cache: "no-store" }));

/** The state another part of the screen read less than `maxAgeMs` ago, or a new read that everyone waiting shares. */
export const getRecentPickupState = (maxAgeMs: number): Promise<PickupState> => {
  const baseUrl = getApiConfig()?.baseUrl;
  if (lastRead && lastRead.baseUrl === baseUrl && Date.now() - lastRead.at < maxAgeMs) return Promise.resolve(lastRead.state);
  if (running && running.baseUrl === baseUrl) return running.read;
  const read = getPickupState().finally(() => { if (running?.read === read) running = null; });
  running = { baseUrl, read };
  return read;
};

export const sendPickup = async (
  carrier: PickupCarrier | "all",
  action: "close" | "reopen",
  by?: string | null
): Promise<PickupState> =>
  readState(await apiClient<unknown>({
    method: "POST",
    path: PICKUP_PATH,
    body: { carrier, action, ...(by ? { by: by.slice(0, 60) } : {}) },
  }));

/** The main switch: on, the site and the systems around it follow the buttons; off, the presses are only kept. */
export const setPickupSwitch = async (on: boolean, by?: string | null): Promise<PickupState> =>
  readState(await apiClient<unknown>({
    method: "POST",
    path: PICKUP_PATH,
    body: { action: "switch", on, ...(by ? { by: by.slice(0, 60) } : {}) },
  }));

/** A site that has the pickup route but not the requested action yet answers it as a bad request. */
export const isPickupSwitchUnsupported = (error: unknown) =>
  error instanceof ApiError && error.details.responseStatus === 400;

/**
 * Sets one of the three modes. A site that only knows the on/off switch still takes "active" and
 * "listen" through it; "hidden" needs a site that knows the modes.
 */
export const setPickupMode = async (mode: PickupMode, by?: string | null): Promise<PickupState> => {
  try {
    return readState(await apiClient<unknown>({
      method: "POST",
      path: PICKUP_PATH,
      body: { action: "mode", mode, ...(by ? { by: by.slice(0, 60) } : {}) },
    }));
  } catch (error) {
    if (mode === "hidden" || !isPickupSwitchUnsupported(error)) throw error;
    return setPickupSwitch(mode === "active", by);
  }
};

/** A shop whose site has no pickup route: the buttons are simply not part of that shop. */
export const isPickupRouteMissing = (error: unknown) =>
  error instanceof ApiError && error.details.responseStatus === 404;
