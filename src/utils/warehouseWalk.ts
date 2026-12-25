interface ShelfRange {
  faces: readonly string[];
  firstPosition: number;
  lastPosition: number;
  firstDistance: number;
  lastDistance: number;
}

interface Walkway {
  from: string;
  to: string;
  length: number;
  aisle?: string;
  shelves?: readonly ShelfRange[];
}

export interface WarehouseLayout {
  station: string;
  preferredAisle?: string;
  walkways: readonly Walkway[];
}

export interface NeededShelf {
  face: string;
  position: number;
}

interface LocatedShelf {
  index: number;
  distance: number;
}

interface Move {
  walkway: number;
  from: string;
  turn?: LocatedShelf;
}

/** How a circuit meets a walkway: it walks all of it, or passes one of its ends, both, or none. */
type Access = "crossed" | "both" | "from" | "to" | "none";

interface Circuit {
  length: number;
  moves: Move[];
  access: Access[];
}

interface CompiledLayout {
  adjacent: ReadonlyMap<string, number[]>;
  circuits: Circuit[];
}

/** Into the aisle from its start up to `near`, and from its end back to `far`. */
interface ReturnTrips {
  distance: number;
  near?: LocatedShelf;
  far?: LocatedShelf;
}

const EPSILON = 1e-8;
const SEARCH_LIMIT = 100_000;

const otherEnd = (walkway: Walkway, from: string) => from === walkway.from ? walkway.to : walkway.from;

const locateShelves = (walkways: readonly Walkway[], shelves: readonly NeededShelf[]) => {
  const located = walkways.map((): LocatedShelf[] => []);
  for (const [index, { face, position }] of shelves.entries()) {
    const ranges = walkways.flatMap((walkway, walkwayIndex) => (walkway.shelves ?? [])
      .filter(range => range.faces.includes(face))
      .map(range => ({
        range, walkwayIndex, beyond: Math.max(range.firstPosition - position, position - range.lastPosition, 0),
      })));
    // A shelf added past the mapped end of its row is visited at that end, so one new code never spoils the walk.
    const nearest = Math.min(...ranges.map(({ beyond }) => beyond));
    const matches = ranges.filter(({ beyond }) => beyond === nearest);
    if (matches.length !== 1) return undefined;

    const { range, walkwayIndex } = matches[0];
    const span = range.lastPosition - range.firstPosition;
    const progress = span ? Math.min(1, Math.max(0, (position - range.firstPosition) / span)) : 0;
    const distance = range.firstDistance + progress * (range.lastDistance - range.firstDistance);
    located[walkwayIndex].push({ index, distance });
  }
  return located.map(stops => stops.sort((a, b) => a.distance - b.distance));
};

const fullCircuit = (layout: WarehouseLayout, adjacent: ReadonlyMap<string, number[]>, crossings: readonly number[]) => {
  const remaining = [...crossings];
  const moves: Move[] = [];
  const visit = (from: string) => {
    for (const walkway of adjacent.get(from) ?? []) {
      while (remaining[walkway] > 0) {
        remaining[walkway]--;
        visit(otherEnd(layout.walkways[walkway], from));
        moves.push({ walkway, from });
      }
    }
  };
  visit(layout.station);
  return remaining.some(Boolean) ? undefined : moves.reverse();
};

/** The shortest return trips into an aisle that is not walked through, by the ends the picker can enter it from. */
const returnTrips = (walkway: Walkway, stops: readonly LocatedShelf[]): Record<Exclude<Access, "crossed">, ReturnTrips> => {
  const upTo = (split: number): ReturnTrips => {
    const near = stops[split - 1];
    const far = stops[split];
    return { near, far, distance: 2 * ((near?.distance ?? 0) + (far ? walkway.length - far.distance : 0)) };
  };
  let both = upTo(0);
  for (let split = 1; split <= stops.length; split++) {
    const trips = upTo(split);
    if (trips.distance < both.distance) both = trips;
  }
  return { both, from: upTo(stops.length), to: upTo(0), none: { distance: stops.length ? Infinity : 0 } };
};

const tracePickingOrder = (
  layout: WarehouseLayout,
  adjacent: ReadonlyMap<string, number[]>,
  circuit: readonly Move[],
  detours: ReadonlyMap<string, Move[]>,
  stops: readonly LocatedShelf[][],
) => {
  const moves: Move[] = [];
  const visited = new Set<string>();
  const addDetours = (node: string) => {
    if (visited.has(node)) return;
    visited.add(node);
    const options = detours.get(node) ?? [];
    moves.push(...options);
  };
  const firstAisle = circuit.find(move => layout.walkways[move.walkway].aisle);
  const startsInPreferredAisle = firstAisle && layout.walkways[firstAisle.walkway].aisle === layout.preferredAisle;
  const hasPreferredDetour = detours.get(layout.station)?.some(move => layout.walkways[move.walkway].aisle === layout.preferredAisle);
  for (const move of circuit) {
    if (move.from !== layout.station || !startsInPreferredAisle || hasPreferredDetour) addDetours(move.from);
    moves.push(move);
  }
  addDetours(layout.station);

  const order = new Set<number>();
  const visitedNodes = new Set<string>();
  const pickAtNode = (node: string) => {
    if (visitedNodes.has(node)) return;
    visitedNodes.add(node);
    for (const index of adjacent.get(node) ?? []) {
      const walkway = layout.walkways[index];
      const distance = node === walkway.from ? 0 : walkway.length;
      for (const stop of stops[index]) {
        if (Math.abs(stop.distance - distance) < EPSILON) order.add(stop.index);
      }
    }
  };
  let entrance: string | undefined;
  for (const move of moves) {
    pickAtNode(move.from);
    const walkway = layout.walkways[move.walkway];
    const ascending = move.from === walkway.from;
    const end = move.turn?.distance ?? (ascending ? walkway.length : 0);
    const start = ascending ? 0 : walkway.length;
    if (!entrance && Math.abs(start - end) > EPSILON) entrance = walkway.aisle;
    const encountered = stops[move.walkway].filter(stop => ascending ? stop.distance <= end + EPSILON : stop.distance >= end - EPSILON);
    const direction = ascending ? 1 : -1;
    encountered.sort((a, b) => direction * (a.distance - b.distance) || a.index - b.index);
    for (const stop of encountered) order.add(stop.index);
  }
  pickAtNode(layout.station);
  return { order: [...order], entrance };
};

/**
 * The walks through full aisles that a layout allows, worked out once. A shortest closed walk uses a link
 * at most twice, and full crossings have even degree at every junction.
 */
const compileLayout = (layout: WarehouseLayout): CompiledLayout | undefined => {
  const { walkways } = layout;
  const adjacent = new Map<string, number[]>();
  for (const [index, walkway] of walkways.entries()) {
    if (!walkway.from || !walkway.to || walkway.from === walkway.to || !Number.isFinite(walkway.length) || walkway.length <= 0) {
      return undefined;
    }
    for (const range of walkway.shelves ?? []) {
      if (!walkway.aisle || !Number.isInteger(range.firstPosition) || !Number.isInteger(range.lastPosition)
        || range.firstPosition > range.lastPosition || !Number.isFinite(range.firstDistance) || !Number.isFinite(range.lastDistance)
        || range.firstDistance < 0 || range.lastDistance < range.firstDistance || range.lastDistance > walkway.length
        || (range.firstPosition === range.lastPosition && range.firstDistance !== range.lastDistance)) return undefined;
    }
    for (const node of [walkway.from, walkway.to]) {
      const edges = adjacent.get(node) ?? [];
      edges.push(index);
      adjacent.set(node, edges);
    }
  }
  if (!adjacent.has(layout.station)) return undefined;

  const circuits: Circuit[] = [];
  const crossings = walkways.map(() => 0);
  const odd = new Set<string>();
  const flip = (node: string) => { if (!odd.delete(node)) odd.add(node); };
  let examined = 0;

  const search = (index: number, length: number) => {
    if (++examined > SEARCH_LIMIT) return;
    if (index === walkways.length) {
      const moves = fullCircuit(layout, adjacent, crossings);
      if (!moves) return;
      const reached = new Set([layout.station, ...moves.map(move => move.from)]);
      circuits.push({
        length, moves,
        access: walkways.map(({ from, to }, walkway) => crossings[walkway] ? "crossed"
          : reached.has(from) ? (reached.has(to) ? "both" : "from") : reached.has(to) ? "to" : "none"),
      });
      return;
    }

    const { from, to, length: walkwayLength } = walkways[index];
    const fromEdges = adjacent.get(from)!;
    const toEdges = adjacent.get(to)!;
    const lastAtFrom = fromEdges[fromEdges.length - 1] === index;
    const lastAtTo = toEdges[toEdges.length - 1] === index;
    for (let count = 0; count <= 2; count++) {
      crossings[index] = count;
      if (count === 1) { flip(from); flip(to); }
      if (!(lastAtFrom && odd.has(from)) && !(lastAtTo && odd.has(to))) {
        search(index + 1, length + count * walkwayLength);
      }
      if (count === 1) { flip(from); flip(to); }
    }
    crossings[index] = 0;
  };
  search(0, 0);
  // Shortest first: once a full circuit alone is longer than the best walk, the rest cannot win.
  return examined > SEARCH_LIMIT ? undefined : { adjacent, circuits: circuits.sort((a, b) => a.length - b.length) };
};

const compiledLayouts = new WeakMap<WarehouseLayout, { value: CompiledLayout | undefined }>();
const compiled = (layout: WarehouseLayout) => {
  let entry = compiledLayouts.get(layout);
  if (!entry) compiledLayouts.set(layout, entry = { value: compileLayout(layout) });
  return entry.value;
};

/** The shortest walks for these shelves: every circuit that ties for the shortest total distance. */
const shortestWalks = (layout: WarehouseLayout, circuits: readonly Circuit[], stops: readonly LocatedShelf[][]) => {
  const detours = layout.walkways.map((walkway, index) => returnTrips(walkway, stops[index]));
  let distance = Infinity;
  let ties: Circuit[] = [];
  for (const circuit of circuits) {
    if (circuit.length > distance + EPSILON) break;
    let total = circuit.length;
    for (const [index, access] of circuit.access.entries()) {
      if (access !== "crossed") total += detours[index][access].distance;
    }
    if (total < distance - EPSILON) { distance = total; ties = [circuit]; }
    else if (total <= distance + EPSILON) ties.push(circuit);
  }
  return { distance, ties, detours };
};

/** How far the picker walks from the station past all these shelves and back; undefined when the layout cannot tell. */
export const warehouseWalkDistance = (layout: WarehouseLayout, shelves: readonly NeededShelf[]) => {
  const circuits = compiled(layout)?.circuits;
  const stops = circuits && locateShelves(layout.walkways, shelves);
  if (!stops) return undefined;
  const { distance } = shortestWalks(layout, circuits, stops);
  return Number.isFinite(distance) ? distance : undefined;
};

export const planWarehouseWalk = (layout: WarehouseLayout, shelves: readonly NeededShelf[]) => {
  const plan = shelves.length ? compiled(layout) : undefined;
  const stops = plan && locateShelves(layout.walkways, shelves);
  if (!stops) return undefined;
  const { walkways, preferredAisle } = layout;
  const { distance, ties, detours } = shortestWalks(layout, plan.circuits, stops);
  if (!Number.isFinite(distance)) return undefined;

  let best: ReturnType<typeof tracePickingOrder> | undefined;
  for (const { moves, access } of ties) {
    const trips = new Map<string, Move[]>();
    const addTrip = (walkway: number, from: string, turn?: LocatedShelf) => {
      if (!turn) return;
      const list = trips.get(from) ?? [];
      const move = { walkway, from, turn };
      if (walkways[walkway].aisle === preferredAisle) list.unshift(move);
      else list.push(move);
      trips.set(from, list);
    };
    for (const [index, reach] of access.entries()) {
      if (reach === "crossed") continue;
      addTrip(index, walkways[index].from, detours[index][reach].near);
      addTrip(index, walkways[index].to, detours[index][reach].far);
    }

    const reverse = [...moves].reverse().map(move => ({ ...move, from: otherEnd(walkways[move.walkway], move.from) }));
    for (const path of [moves, reverse]) {
      const route = tracePickingOrder(layout, plan.adjacent, path, trips, stops);
      if (route.order.length !== shelves.length) continue;
      if (!best || (preferredAisle && route.entrance === preferredAisle && best.entrance !== preferredAisle)) best = route;
    }
  }
  return best && { ...best, distance };
};
