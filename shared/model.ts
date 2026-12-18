import { z } from "zod";
export const loc = z.object({ root: z.string().min(1), path: z.string() });
export type Loc = z.infer<typeof loc>;
export const conflict = z.enum(["keep", "replace", "skip"]);
export const preferences = z.object({
  conflict,
  tab: z.enum(["files", "jobs", "devices"]),
  left: z.string(),
  right: z.string(),
  phone: z.string(),
  writable: z.boolean(),
});
export type Preferences = z.infer<typeof preferences>;
export const defaults: Preferences = {
  conflict: "replace",
  tab: "files",
  left: "",
  right: "",
  phone: "",
  writable: false,
};
export const order = z.object({
  to: z.string(),
  items: z.array(loc).min(1),
  dest: loc,
  conflict,
});
export type Order = z.infer<typeof order>;
export const action = z.enum(["pause", "resume", "cancel", "retry", "relay"]);
export const meta = z.object({
  id: z.string().uuid(),
  size: z.number().int().nonnegative(),
  dest: loc,
  conflict,
  mtime: z.number(),
});
export type Meta = z.infer<typeof meta>;
export type Peer = {
  id: string;
  name: string;
  ip: string;
  os: string;
  owned: boolean;
  online: boolean;
  endpoint: string;
  via: string;
};
export type Root = {
  id: string;
  dir: string;
  writable: boolean;
  free?: number;
};
export type Entry = { name: string; dir: boolean; size: number; mtime: number };
export type Route = {
  kind: "lan" | "p2p" | "peer" | "derp" | "offline" | "waiting";
  endpoint: string;
  rtt?: number;
};
export type Job = Meta & {
  batchId?: string;
  from: string;
  to: string;
  controller?: string;
  route?: Route;
  src: Loc;
  dir: boolean;
  offset: number;
  status:
    | "queued"
    | "sending"
    | "checking"
    | "paused"
    | "offline"
    | "relay"
    | "done"
    | "cancelled"
    | "failed"
    | "skipped";
  error?: string;
  sha?: string;
  result?: string;
  allow: boolean;
  speed: number;
  created: number;
};
export type DeviceRole = "computer" | "phone" | "blocked" | "other";
export type Device = Peer & { role: DeviceRole; route: Route };
export type Dashboard = {
  self: string;
  home: string;
  listen: string;
  issue: string;
  devices: Device[];
  jobs: Job[];
  favorites: { id: string; host: string; loc: Loc }[];
};
export type Listing = { roots: Root[]; entries: Entry[]; writable?: boolean };
export function canWrite(listing?: Listing, loc?: Loc) {
  // Earlier Transfer versions only advertised permissions on each root.
  return (
    listing?.writable ??
    listing?.roots.find((r) => r.id === loc?.root)?.writable
  );
}
export const command = z.discriminatedUnion("op", [
  z.object({ op: z.literal("state") }),
  z.object({
    op: z.literal("preferences"),
    patch: preferences.partial().optional(),
  }),
  z.object({ op: z.literal("jobs"), host: z.string() }),
  z.object({
    op: z.literal("root"),
    dir: z.string().min(1),
    writable: z.boolean(),
  }),
  z.object({ op: z.literal("unroot"), id: z.string() }),
  z.object({ op: z.literal("block"), id: z.string(), blocked: z.boolean() }),
  z.object({ op: z.literal("favorite"), host: z.string(), loc }),
  z.object({ op: z.literal("list"), host: z.string(), loc: loc.optional() }),
  z.object({ op: z.literal("mkdir"), host: z.string(), loc }),
  z.object({
    op: z.literal("start"),
    host: z.string(),
    order,
    tracked: z.boolean().optional(),
  }),
  z.object({
    op: z.literal("action"),
    host: z.string(),
    id: z.string(),
    action,
  }),
  z.object({ op: z.literal("route"), host: z.string(), to: z.string() }),
  z.object({ op: z.literal("speed"), host: z.string(), to: z.string() }),
  z.object({
    op: z.literal("link"),
    host: z.string(),
    phone: z.string(),
    loc,
    mode: z.enum(["get", "put"]),
    conflict: conflict.optional(),
  }),
]);
export type Command = z.infer<typeof command>;
export const CHUNK = 8 * 1024 * 1024;
export const terminal = (s: Job["status"]) =>
  ["done", "skipped", "cancelled"].includes(s);
export function join(dir: Loc, name: string) {
  return { ...dir, path: dir.path ? dir.path + "/" + name : name };
}
export const fmt = (n: number) => {
  const u = Math.max(0, Math.min(4, Math.floor(Math.log2(n || 1) / 10)));
  return (
    (n / 1024 ** u).toFixed(u ? 1 : 0) +
    " " +
    ["B", "KiB", "MiB", "GiB", "TiB"][u]
  );
};
