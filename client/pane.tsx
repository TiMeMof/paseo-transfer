import { useMessages } from "./messages";
import React, { useRef, useState } from "react";
import { View, ScrollView, Pressable } from "react-native";
import {
  type Command,
  type Dashboard,
  type Entry,
  type Loc,
  type Listing,
  canWrite,
  join,
  fmt,
} from "../shared/model";
import {
  T,
  Ico,
  Button,
  Field,
  Dot,
  DeviceTile,
  FileIcon,
  alpha,
  row,
  flex,
  useTheme,
} from "./ui";
import { drag, drop } from "./web";
export type PaneState = { host: string; loc?: Loc; names: string[] };
export type Run = (cmd: Command, done?: (v: any) => void) => void;
type Msg = ReturnType<typeof useMessages>;
const pad = (n: number) => String(n).padStart(2, "0");
/** Finder-style short date: today and yesterday get a time, older dates get month and day. */
export function when(ms: number, t: Msg) {
  const d = new Date(ms),
    now = new Date();
  const time = pad(d.getHours()) + ":" + pad(d.getMinutes());
  const day = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  if (ms >= day) return t("today", { time });
  if (ms >= day - 864e5) return t("yesterday", { time });
  return d.toLocaleDateString(undefined, {
    year: d.getFullYear() === now.getFullYear() ? undefined : "numeric",
    month: "short",
    day: "numeric",
  });
}
export const base = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() || p;
export function Pane({
  index,
  model,
  state: s,
  change,
  chooseHost,
  listing,
  busy,
  error,
  run,
  onDrop,
  mobile,
  devices,
  compact,
}: {
  index: number;
  model: Dashboard;
  state: PaneState;
  change: (v: PaneState) => void;
  chooseHost: (id: string) => void;
  listing?: Listing;
  busy: boolean;
  error: string;
  run: Run;
  onDrop: (name: string) => void;
  mobile: (loc: Loc, mode: "get" | "put") => void;
  devices: () => void;
  compact: boolean;
}) {
  const t = useMessages();
  const { colors: c } = useTheme();
  const [menu, toggle] = useState(false),
    [creating, create] = useState(false),
    [dir, set] = useState(""),
    [limit, show] = useState(100),
    [q, search] = useState("");
  const last = useRef({ name: "", at: 0 });
  const dev = model.devices.find((d) => d.id === s.host),
    self = s.host === model.self,
    loc = s.loc,
    root = listing?.roots.find((r) => r.id === loc?.root);
  const writable = canWrite(listing, loc);
  const favs = model.favorites.filter((f) => f.host === s.host);
  const has = favs.some(
    (f) => f.loc.root === loc?.root && f.loc.path === loc?.path,
  );
  const jump = (loc?: Loc, host = s.host) => {
    change({ host, names: [], loc });
    show(100);
    search("");
    toggle(false);
    create(false);
  };
  const back = () =>
    jump(
      loc?.path
        ? { ...loc, path: loc.path.split("/").slice(0, -1).join("/") }
        : undefined,
    );
  const list =
    listing?.entries.filter((e) =>
      e.name.toLowerCase().includes(q.toLowerCase()),
    ) ?? [];
  const selected = listing?.entries.find((e) => e.name === s.names[0]);
  function select(name: string) {
    change({
      ...s,
      names: s.names.includes(name)
        ? s.names.filter((n) => n !== name)
        : [...s.names, name],
    });
  }
  // A press selects, like a click in Finder. A second press on the same folder opens it.
  function press(e: Entry) {
    const now = Date.now();
    const twice = last.current.name === e.name && now - last.current.at < 420;
    last.current = { name: twice ? "" : e.name, at: now };
    if (twice && e.dir && loc) jump(join(loc, e.name));
    else select(e.name);
  }
  const parts = loc?.path ? loc.path.split("/") : [];
  const crumbs = loc
    ? [
        { label: base(root?.dir ?? ""), loc: { ...loc, path: "" } },
        ...parts.map((p, i) => ({
          label: p,
          loc: { ...loc, path: parts.slice(0, i + 1).join("/") },
        })),
      ]
    : [];
  const status = dev
    ? dev.online
      ? { color: c.statusSuccess, text: t("online") }
      : { color: c.foregroundMuted, text: t("away") }
    : undefined;
  return (
    <View
      ref={(n) => drop(n, index, onDrop)}
      style={{
        flex: compact ? undefined : 1,
        minWidth: 0,
        borderWidth: 1,
        borderColor: c.border,
        borderRadius: 11,
        backgroundColor: c.surface0,
        overflow: "hidden",
        shadowColor: "#000",
        shadowOpacity: 0.05,
        shadowRadius: 8,
        shadowOffset: { width: 0, height: 2 },
      }}
    >
      <View
        style={{
          paddingVertical: 10,
          paddingHorizontal: 12,
          gap: 9,
          backgroundColor: c.surface1,
          borderBottomWidth: 1,
          borderColor: c.border,
        }}
      >
        <View style={row}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("chooseDevice")}
            onPress={() => toggle(!menu)}
            style={{ ...row, ...flex, gap: 10 }}
          >
            <DeviceTile device={dev} self={self} />
            <View style={flex}>
              <View style={{ ...row, gap: 4 }}>
                <T weight="600" cut>
                  {dev?.name || t("choose")}
                </T>
                <Ico name={menu ? "ChevronUp" : "ChevronDown"} size={13} />
              </View>
              {dev && (
                <T size="sm" muted cut>
                  {self
                    ? t("thisComputer") + " · " + dev.os
                    : dev.os + " · " + dev.ip}
                </T>
              )}
            </View>
          </Pressable>
          {status && (
            <View style={{ ...row, gap: 6 }}>
              <Dot color={status.color} />
              <T size="sm" muted>
                {status.text}
              </T>
            </View>
          )}
        </View>
        {menu && (
          <View
            style={{
              borderWidth: 1,
              borderColor: c.border,
              borderRadius: 8,
              backgroundColor: c.surface0,
              padding: 4,
            }}
          >
            {model.devices
              .filter((d) => d.role === "computer")
              .map((d) => (
                <Pressable
                  key={d.id}
                  accessibilityRole="radio"
                  aria-checked={d.id === s.host}
                  accessibilityLabel={d.name}
                  onPress={() => {
                    chooseHost(d.id);
                    jump(undefined, d.id);
                  }}
                  style={({
                    hovered,
                  }: {
                    pressed: boolean;
                    hovered?: boolean;
                  }) => ({
                    ...row,
                    height: 32,
                    paddingHorizontal: 8,
                    borderRadius: 6,
                    backgroundColor: hovered ? c.surface2 : "transparent",
                  })}
                >
                  <DeviceTile device={d} self={d.id === model.self} size={22} />
                  <View style={flex}>
                    <T cut color={d.online ? c.foreground : c.foregroundMuted}>
                      {d.name}
                    </T>
                  </View>
                  {d.id === s.host && (
                    <Ico name="Check" size={14} color={c.accent} />
                  )}
                </Pressable>
              ))}
            <Pressable
              accessibilityRole="button"
              onPress={devices}
              style={{ ...row, height: 30, paddingHorizontal: 8 }}
            >
              <T size="sm" color={c.accent}>
                {t("openDevices")}
              </T>
            </Pressable>
          </View>
        )}
        {dev && (
          <View style={{ ...row, gap: 6 }}>
            <Button
              icon="ChevronLeft"
              label={t("back")}
              small
              disabled={!loc}
              on={back}
            />
            <View style={{ ...row, ...flex, gap: 3, overflow: "hidden" }}>
              {loc ? (
                crumbs.map((p, i) => {
                  const end = i === crumbs.length - 1;
                  return (
                    <React.Fragment key={i}>
                      {i > 0 && <Ico name="ChevronRight" size={11} />}
                      {i === 0 && (
                        <Ico name="Folder" size={13} color="#5aa6ee" />
                      )}
                      <Pressable
                        disabled={end}
                        onPress={() => jump(p.loc)}
                        style={{ flexShrink: end ? 1 : 2, minWidth: 0 }}
                      >
                        <T
                          size="sm"
                          cut
                          weight={end ? "500" : "400"}
                          color={end ? c.foreground : c.foregroundMuted}
                        >
                          {p.label}
                        </T>
                      </Pressable>
                    </React.Fragment>
                  );
                })
              ) : (
                <T size="sm" muted>
                  {t("folders")}
                </T>
              )}
            </View>
            {loc && (
              <>
                <Field
                  value={q}
                  on={search}
                  placeholder={t("search")}
                  icon="Search"
                  width={compact ? 110 : 132}
                />
                {writable && (
                  <Button
                    icon="FolderPlus"
                    label={t("newFolder")}
                    ghost
                    small
                    on={() => create(!creating)}
                  />
                )}
                <Button
                  icon="Star"
                  label={has ? t("unfavorite") : t("favorite")}
                  ghost
                  small
                  on={() => run({ op: "favorite", host: s.host, loc })}
                />
              </>
            )}
          </View>
        )}
        {creating && loc && (
          <View style={{ ...row, gap: 6 }}>
            <Field
              value={dir}
              on={set}
              placeholder={t("folderName")}
              icon="Folder"
            />
            <Button
              small
              disabled={!dir || /[\/\\]/.test(dir)}
              on={() =>
                run({ op: "mkdir", host: s.host, loc: join(loc, dir) }, () => {
                  set("");
                  create(false);
                })
              }
            >
              {t("create")}
            </Button>
            <Button small ghost on={() => create(false)}>
              {t("cancelCreate")}
            </Button>
          </View>
        )}
      </View>
      {loc && list.length > 0 && !busy && !error && (
        <View
          style={{
            ...row,
            gap: 0,
            paddingLeft: 40,
            paddingRight: 16,
            paddingVertical: 5,
            borderBottomWidth: 1,
            borderColor: c.border,
          }}
        >
          <View style={flex}>
            <T size="xs" muted>
              {t("name")}
            </T>
          </View>
          {!compact && (
            <View style={{ width: 100 }}>
              <T size="xs" muted>
                {t("modified")}
              </T>
            </View>
          )}
          <View style={{ width: 70, alignItems: "flex-end" }}>
            <T size="xs" muted>
              {t("size")}
            </T>
          </View>
        </View>
      )}
      <ScrollView
        nestedScrollEnabled
        style={{
          minHeight: compact ? 125 : 250,
          maxHeight: compact ? 300 : 440,
        }}
        contentContainerStyle={{ padding: 5 }}
      >
        {busy ? (
          <Empty>{t("reading")}</Empty>
        ) : error ? (
          <Empty color={c.statusDanger}>{error}</Empty>
        ) : !dev ? (
          <Empty
            title={t("waitPeer")}
            action={<Button on={devices}>{t("openDevices")}</Button>}
          >
            {t("setupPeer")}
          </Empty>
        ) : !loc ? (
          <>
            {listing?.roots.map((r) => (
              <Pressable
                key={r.id}
                accessibilityRole="button"
                accessibilityLabel={r.dir}
                onPress={() => jump({ root: r.id, path: "" })}
                style={({
                  hovered,
                }: {
                  pressed: boolean;
                  hovered?: boolean;
                }) => ({
                  ...row,
                  gap: 10,
                  paddingVertical: 7,
                  paddingHorizontal: 9,
                  borderRadius: 7,
                  backgroundColor: hovered ? c.surface1 : "transparent",
                })}
              >
                <FileIcon name={r.dir} dir size={24} />
                <View style={flex}>
                  <T weight="500" cut>
                    {base(r.dir)}
                  </T>
                  <T size="sm" muted cut>
                    {r.dir}
                  </T>
                </View>
                <View style={{ alignItems: "flex-end" }}>
                  <T size="sm" muted>
                    {r.writable ? t("readWrite") : t("readOnly")}
                  </T>
                  <T size="xs" muted>
                    {r.free != null
                      ? t("space", { size: fmt(r.free) })
                      : t("unavailable")}
                  </T>
                </View>
              </Pressable>
            ))}
            {listing?.roots.length === 0 && (
              <Empty
                title={t("noFolders")}
                action={<Button on={devices}>{t("permissions")}</Button>}
              >
                {t("choosePaths")}
              </Empty>
            )}
            {favs.map((f) => (
              <Pressable
                key={f.id}
                accessibilityRole="button"
                onPress={() => jump(f.loc)}
                style={({
                  hovered,
                }: {
                  pressed: boolean;
                  hovered?: boolean;
                }) => ({
                  ...row,
                  gap: 10,
                  paddingVertical: 7,
                  paddingHorizontal: 9,
                  borderRadius: 7,
                  backgroundColor: hovered ? c.surface1 : "transparent",
                })}
              >
                <View style={{ width: 24, alignItems: "center" }}>
                  <Ico name="Star" size={15} color="#e3a21a" />
                </View>
                <View style={flex}>
                  <T cut>
                    {base(f.loc.path) ||
                      base(
                        listing?.roots.find((r) => r.id === f.loc.root)?.dir ??
                          "",
                      )}
                  </T>
                </View>
              </Pressable>
            ))}
          </>
        ) : (
          <>
            {list.length === 0 && (
              <Empty>{q ? t("noMatches") : t("empty")}</Empty>
            )}
            {list.slice(0, limit).map((e, i) => {
              const checked = s.names.includes(e.name);
              return (
                <Pressable
                  key={e.name}
                  ref={(n) => drag(n, index, e.name)}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked }}
                  accessibilityLabel={e.name}
                  onPress={() => press(e)}
                  style={{
                    ...row,
                    gap: 0,
                    height: 30,
                    paddingLeft: 8,
                    paddingRight: 11,
                    borderRadius: 6,
                    backgroundColor: checked
                      ? alpha(c.accent, 0.13)
                      : i % 2
                        ? c.surface1
                        : "transparent",
                  }}
                >
                  <FileIcon name={e.name} dir={e.dir} />
                  <View style={{ ...row, ...flex, gap: 2, paddingLeft: 8 }}>
                    <T cut>{e.name}</T>
                    {e.dir && (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t("openFolder", { name: e.name })}
                        hitSlop={8}
                        onPress={() => jump(join(loc, e.name))}
                        style={{ padding: 3 }}
                      >
                        <Ico name="ChevronRight" size={13} />
                      </Pressable>
                    )}
                  </View>
                  {!compact && (
                    <View style={{ width: 100 }}>
                      <T size="sm" muted cut>
                        {when(e.mtime, t)}
                      </T>
                    </View>
                  )}
                  <View style={{ width: 70, alignItems: "flex-end" }}>
                    <T size="sm" muted>
                      {e.dir ? "—" : fmt(e.size)}
                    </T>
                  </View>
                </Pressable>
              );
            })}
            {list.length > limit && (
              <View style={{ padding: 8, alignItems: "center" }}>
                <Button small on={() => show(limit + 100)}>
                  {t("more", { remaining: list.length - limit })}
                </Button>
              </View>
            )}
          </>
        )}
      </ScrollView>
      {loc && (
        <View
          style={{
            ...row,
            gap: 6,
            height: 36,
            paddingLeft: 13,
            paddingRight: 6,
            borderTopWidth: 1,
            borderColor: c.border,
            backgroundColor: c.surface1,
          }}
        >
          <View style={flex}>
            <T size="sm" muted cut>
              {s.names.length
                ? t("countSelected", {
                    count: list.length,
                    selected: s.names.length,
                  })
                : list.length === 1
                  ? t("countOne")
                  : t("count", { count: list.length })}
              {root?.free != null
                ? " · " + t("space", { size: fmt(root.free) })
                : ""}
              {writable ? "" : " · " + t("readOnly")}
            </T>
          </View>
          {list.length > 0 && (
            <Button
              ghost
              small
              on={() =>
                change({
                  ...s,
                  names: s.names.length ? [] : list.map((e) => e.name),
                })
              }
            >
              {s.names.length ? t("clear") : t("selectAll")}
            </Button>
          )}
          {selected && !selected.dir && s.names.length === 1 && (
            <Button
              ghost
              small
              icon="Smartphone"
              label={t("sendToPhone")}
              on={() => mobile(join(loc, selected.name), "get")}
            />
          )}
          {writable && (
            <Button
              ghost
              small
              icon="Upload"
              label={t("upload")}
              on={() => mobile(loc, "put")}
            />
          )}
        </View>
      )}
    </View>
  );
}
function Empty({
  children,
  title,
  action,
  color,
}: {
  children: React.ReactNode;
  title?: string;
  action?: React.ReactNode;
  color?: string;
}) {
  return (
    <View style={{ padding: 20, gap: 10, alignItems: "flex-start" }}>
      {title && <T weight="500">{title}</T>}
      <T size="sm" muted={!color} color={color} select>
        {children}
      </T>
      {action}
    </View>
  );
}
