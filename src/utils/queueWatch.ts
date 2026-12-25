/**
 * When the open list view reads the whole picking queue again.
 *
 * The queue is four parallel reads (about 4 seconds of the shop server's work), and every open screen used to repeat them
 * every 30 seconds, day and night. The shop site now answers with a short mark per order status (`queue` in
 * wc/v3/s3/pickup): the same mark means that no order entered, left or changed. The screen asks for the mark, and reads the
 * queue only when it changed. A shop whose site gives no mark is read as before.
 */
export type QueueMarks = Record<string, string>;

/** Stock and other product data can change without an order changing, so the whole queue is still read this often. */
export const FULL_READ_MS = 5 * 60_000;
/** At night, on a screen nobody has touched for half an hour, one check in five minutes is enough. */
export const QUIET_AFTER_MS = 30 * 60_000;
export const QUIET_CHECK_MS = 5 * 60_000;

/** null: the site gave no mark. A status the site did not list has no orders in it. */
export const queueMark = (marks: QueueMarks | null | undefined, status: string | null): string | null => {
  if (!marks || typeof marks !== "object") return null;
  if (!status) return JSON.stringify(marks);
  return marks[status.replace(/^wc-/, "")] ?? "0";
};

export const shouldReadQueue = (
  { mark, seen, lastFullAt, now }: { mark: string | null; seen: string | null; lastFullAt: number; now: number }
) => mark === null || mark !== seen || now - lastFullAt >= FULL_READ_MS;

export const isQuietTime = (now: Date, lastTouchAt: number) => {
  const hour = now.getHours();
  return (hour < 7 || hour >= 19) && now.getTime() - lastTouchAt >= QUIET_AFTER_MS;
};
