import { useMessages } from "./messages";
import React, { useState } from "react";
import { View, ScrollView, Pressable } from "react-native";
import {
  type Command,
  type Dashboard,
  type Loc,
  type Listing,
  canWrite,
  join,
  fmt,
} from "../shared/model";
import { T, Button, Field, row, flex, useTheme } from "./ui";
import { drag, drop } from "./web";
export type PaneState = { host: string; loc?: Loc; names: string[] };
export type Run = (cmd: Command, done?: (v: any) => void) => void;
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
  const dev = model.devices.find((d) => d.id === s.host),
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
  return (
    <View
      ref={(n) => drop(n, index, onDrop)}
      style={{
        flex: compact ? undefined : 1,
        minWidth: 0,
        borderWidth: 1,
        borderColor: c.border,
        borderRadius: 14,
        backgroundColor: c.surface1,
        overflow: "hidden",
      }}
    >
      <View style={{ padding: 13, gap: 10 }}>
        <View style={row}>
          <View style={flex}>
            <T muted>{index ? t("right") : t("left")}</T>
          </View>
          <T muted>
            {dev?.os} {dev?.ip}
          </T>
        </View>
        <Pressable
          accessibilityRole="button"
          onPress={() => toggle(!menu)}
          style={{ ...row, justifyContent: "space-between" }}
        >
          <T large bold>
            {dev?.name || t("choose")} ⌄
          </T>
          <T color={dev?.online ? c.statusSuccess : c.foregroundMuted}>
            {dev ? (dev.online ? t("online") : t("away")) : "＋"}
          </T>
        </Pressable>
        {menu && (
          <View style={row}>
            {model.devices
              .filter((d) => d.role === "computer")
              .map((d) => (
                <Button
                  key={d.id}
                  on={() => {
                    chooseHost(d.id);
                    jump(undefined, d.id);
                  }}
                  selected={d.id === s.host}
                >
                  {d.name}
                </Button>
              ))}
            <Button on={devices}>{t("devices")}</Button>
          </View>
        )}
        {loc ? (
          <>
            <View style={row}>
              <Button on={back}>↑</Button>
              <View style={flex}>
                <T cut select>
                  {root?.dir}
                  {loc.path ? "/" + loc.path : ""}
                </T>
                <T muted>
                  {writable ? t("writable") : t("readOnly")}
                  {root?.free != null
                    ? " · " + t("space", { size: fmt(root.free) })
                    : ""}
                </T>
              </View>
              <Button on={() => run({ op: "favorite", host: s.host, loc })}>
                {has ? "★" : "☆"}
              </Button>
            </View>
            <View style={row}>
              <Field value={q} on={search} placeholder={t("search")} />
              {writable && (
                <Button on={() => create(!creating)}>{t("newFolder")}</Button>
              )}
            </View>
            {creating && (
              <View style={row}>
                <Field value={dir} on={set} placeholder={t("folderName")} />
                <Button
                  disabled={!dir || /[\/\\]/.test(dir)}
                  on={() =>
                    run(
                      { op: "mkdir", host: s.host, loc: join(loc, dir) },
                      () => {
                        set("");
                        create(false);
                      },
                    )
                  }
                >
                  {t("create")}
                </Button>
              </View>
            )}
          </>
        ) : (
          <T muted>{t("folders")}</T>
        )}
      </View>
      <ScrollView
        nestedScrollEnabled
        style={{
          minHeight: compact ? 125 : 235,
          maxHeight: compact ? 270 : 445,
          borderTopWidth: 1,
          borderColor: c.border,
          backgroundColor: c.surface0,
        }}
        contentContainerStyle={{ padding: 7, gap: 2 }}
      >
        {busy ? (
          <T muted>{t("reading")}</T>
        ) : error ? (
          <T color={c.statusDanger}>{error}</T>
        ) : !dev ? (
          <View style={{ padding: 18, gap: 14 }}>
            <T bold>{t("waitPeer")}</T>
            <T muted>{t("setupPeer")}</T>
            <Button on={devices}>{t("openDevices")}</Button>
          </View>
        ) : !loc ? (
          <>
            {listing?.roots.map((r) => (
              <Pressable
                key={r.id}
                onPress={() => jump({ root: r.id, path: "" })}
                style={{ padding: 10, gap: 5 }}
              >
                <T bold>{r.dir}</T>
                <T muted>
                  {r.writable ? t("readWrite") : t("readOnly")} ·{" "}
                  {r.free != null
                    ? t("space", { size: fmt(r.free) })
                    : t("unavailable")}
                </T>
              </Pressable>
            ))}
            {listing?.roots.length === 0 && (
              <View style={{ padding: 18, gap: 14 }}>
                <T bold>{t("noFolders")}</T>
                <T muted>{t("choosePaths")}</T>
                <Button on={devices}>{t("permissions")}</Button>
              </View>
            )}
            {favs.map((f) => (
              <Pressable
                key={f.id}
                onPress={() => jump(f.loc)}
                style={{ padding: 10 }}
              >
                <T cut>
                  ★{" "}
                  {f.loc.path ||
                    listing?.roots.find((r) => r.id === f.loc.root)?.dir}
                </T>
              </Pressable>
            ))}
          </>
        ) : (
          <>
            {list.length === 0 && (
              <View style={{ padding: 18 }}>
                <T muted>{q ? t("noMatches") : t("empty")}</T>
              </View>
            )}
            {list.slice(0, limit).map((e) => {
              const checked = s.names.includes(e.name);
              return (
                <View
                  key={e.name}
                  ref={(n) => drag(n, index, e.name)}
                  style={{
                    ...row,
                    flexWrap: "nowrap",
                    paddingVertical: 5,
                    paddingHorizontal: 6,
                    borderRadius: 7,
                    backgroundColor: checked ? c.surface2 : c.surface0,
                  }}
                >
                  <Pressable
                    onPress={() => select(e.name)}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked }}
                    style={{ padding: 5 }}
                  >
                    <T color={checked ? c.accent : c.foregroundMuted}>
                      {checked ? "☑" : "□"}
                    </T>
                  </Pressable>
                  <Pressable
                    onPress={() =>
                      e.dir ? jump(join(loc, e.name)) : select(e.name)
                    }
                    style={flex}
                  >
                    <T cut bold={e.dir}>
                      {e.name}
                    </T>
                  </Pressable>
                  <T muted>{e.dir ? t("folder") : fmt(e.size)}</T>
                </View>
              );
            })}
            {list.length > limit && (
              <Button on={() => show(limit + 100)}>
                {t("more", { remaining: list.length - limit })}
              </Button>
            )}
          </>
        )}
      </ScrollView>
      {loc && (
        <View
          style={{
            ...row,
            padding: 10,
            borderTopWidth: 1,
            borderColor: c.border,
          }}
        >
          <Button
            on={() =>
              change({
                ...s,
                names: s.names.length ? [] : list.map((e) => e.name),
              })
            }
          >
            {s.names.length
              ? t("clear", { selected: s.names.length })
              : t("selectAll")}
          </Button>
          {writable && (
            <Button on={() => mobile(loc, "put")}>{t("upload")}</Button>
          )}
          {selected && !selected.dir && s.names.length === 1 && (
            <Button on={() => mobile(join(loc, selected.name), "get")}>
              {t("sendToPhone")}
            </Button>
          )}
        </View>
      )}
    </View>
  );
}
