import { useMessages } from "./messages";
import React, { useState, useEffect } from "react";
import { View, ScrollView, Pressable } from "react-native";
import {
  useRpc,
  openExternalUrl,
  type PluginScreenProps,
} from "@getpaseo/plugin/client";
import { copyText } from "@getpaseo/plugin/client/ui";
import {
  type QueryStatus,
  useMutation,
  useQuery,
  useQueries,
  useQueryClient,
} from "@tanstack/react-query";
import {
  type Dashboard,
  canWrite,
  type Command,
  type Loc,
  type Job,
  type Listing,
  type Route,
  type Preferences,
  fmt,
  join,
  terminal,
} from "../shared/model";
import { transfer } from "../shared/rpc";
import {
  Theme,
  T,
  Ico,
  Button,
  Banner,
  Card,
  Field,
  Group,
  Section,
  Segmented,
  RouteTag,
  DeviceTile,
  FileIcon,
  Dot,
  Bar,
  alpha,
  flex,
  row,
  wrap,
  useTheme,
} from "./ui";
import { Pane, type Run, type PaneState, when, base } from "./pane";
const pages = ["files", "jobs", "devices"] as const;
const policies = ["keep", "skip", "replace"] as const;
type Remember = (patch: Partial<Preferences>) => void;
type PollState = { state: { status: QueryStatus } };
function message(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}
export function Transfer(props: PluginScreenProps) {
  const api = useRpc(transfer);
  const t = useMessages();
  const saved = useQuery({
    queryKey: ["transfer-preferences", props.host.id],
    queryFn: async () => (await api({ op: "preferences" })) as Preferences,
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
  });
  return (
    <Theme.Provider value={props.theme}>
      {saved.isPending ? (
        <T muted>{t("connecting")}</T>
      ) : saved.isError ? (
        <T color={props.theme.colors.statusDanger}>{message(saved.error)}</T>
      ) : (
        <Body key={props.host.id} {...props} initial={saved.data} />
      )}
    </Theme.Provider>
  );
}
function Body({
  host,
  layout,
  params,
  initial,
}: PluginScreenProps & { initial: Preferences }) {
  const t = useMessages();
  const api = useRpc(transfer),
    cache = useQueryClient(),
    { colors: c } = useTheme();
  const [options, setOptions] = useState<Preferences>(() =>
    params.tab === "jobs" ? { ...initial, tab: "jobs" } : initial,
  );
  const { tab, phone, conflict: policy } = options;
  const [warning, alert] = useState(""),
    [toast, say] = useState("");
  const save = useMutation({
    scope: { id: "transfer-preferences-" + host.id },
    mutationFn: (patch: Partial<Preferences>) =>
      api({ op: "preferences", patch }),
    onError: (error) => alert(message(error)),
  });
  const remember: Remember = (patch) => {
    setOptions((old) => ({ ...old, ...patch }));
    cache.setQueryData<Preferences>(
      ["transfer-preferences", host.id],
      (old) => old && { ...old, ...patch },
    );
    save.mutate(patch);
  };
  const [sides, update] = useState<PaneState[]>([
    { host: initial.left, names: [] },
    { host: initial.right, names: [] },
  ]);
  const [mobileUrl, url] = useState("");
  const prefix = ["paseo-transfer", host.id];
  const state = useQuery({
    queryKey: [...prefix, "state"],
    queryFn: async () => (await api({ op: "state" })) as Dashboard,
    refetchInterval: 2000,
    retry: false,
  });
  const model = state.data;
  const computers = model?.devices.filter((d) => d.role === "computer") ?? [];
  const remote = computers.filter((d) => d.id !== model?.self && d.online);
  const phones = model?.devices.filter((d) => d.role === "phone") ?? [];
  const selectedPhone =
    phones.find((d) => d.id === phone) ??
    phones.find((d) => d.online) ??
    phones[0];
  const computer = (id: string) => computers.find((d) => d.id === id);
  useEffect(() => {
    if (!model?.self) return;
    update((old) => {
      const a = computer(options.left) ? options.left : model.self;
      const b =
        computer(options.right)?.id ??
        computer(old[1].host)?.id ??
        computers.find((d) => d.id !== a && d.online)?.id ??
        "";
      if (a === old[0].host && b === old[1].host) return old;
      return [a, b].map((host, i) =>
        host === old[i].host ? old[i] : { host, names: [] },
      );
    });
  }, [
    options.left,
    options.right,
    model?.self,
    computers.map((d) => d.id + "-" + d.online).join(),
  ]);
  const views = useQueries({
    queries: sides.map((s, i) => ({
      queryKey: [...prefix, "dir", i, s.host, s.loc],
      enabled: !!computer(s.host)?.online,
      queryFn: async () =>
        (await api({ op: "list", host: s.host, loc: s.loc })) as Listing,
      retry: false,
      staleTime: 3000,
      refetchInterval: (q: PollState) =>
        q.state.status === "error" && !s.loc ? 15000 : false,
    })),
  });
  const others = useQueries({
    queries: remote.map((d) => ({
      queryKey: [...prefix, "jobs", d.id],
      queryFn: async () => (await api({ op: "jobs", host: d.id })) as Job[],
      refetchInterval: (q: PollState) =>
        q.state.status === "error" ? 30000 : 3000,
      retry: false,
    })),
  });
  const services = new Map(remote.map((d, i) => [d.id, others[i].status]));
  const jobs = [
    ...(model?.jobs ?? []),
    ...others.flatMap((q) => q.data ?? []),
  ].sort((a, b) => b.created - a.created);
  const running = jobs.filter(
    (j) => !terminal(j.status) && j.status !== "failed",
  );
  useEffect(() => {
    if (jobs.some((j) => j.status === "done"))
      void cache.invalidateQueries({ queryKey: [...prefix, "dir"] });
  }, [jobs.filter((j) => j.status === "done").length]);
  const run: Run = (cmd, done) => {
    alert("");
    say("");
    api(cmd)
      .then((v) => {
        done?.(v);
        const queryKey = cmd.op === "block" ? [...prefix, "state"] : prefix;
        return cache.invalidateQueries({ queryKey });
      })
      .catch((e) => alert(message(e)));
  };
  function change(i: number, p: PaneState) {
    update((v) => v.map((s, k) => (k === i ? p : s)));
  }
  function ready(i: number) {
    return (
      sides.every((s) => computer(s.host)?.online) &&
      sides[i].host !== sides[1 - i].host &&
      sides[i].loc &&
      canWrite(views[1 - i].data, sides[1 - i].loc)
    );
  }
  function send(i: number, name?: string) {
    const a = sides[i],
      b = sides[1 - i];
    if (!ready(i) || !a.loc || !b.loc) {
      alert(t("selectDest"));
      return;
    }
    const names = name && !a.names.includes(name) ? [name] : a.names;
    if (!names.length) return;
    run(
      {
        op: "start",
        host: a.host,
        order: {
          to: b.host,
          items: names.map((n) => join(a.loc!, n)),
          dest: b.loc,
          conflict: policy,
        },
      },
      (n) => {
        say(t("added", { total: n }));
        change(i, { ...a, names: [] });
      },
    );
  }
  function mobile(i: number, loc: Loc, mode: "get" | "put") {
    const id = selectedPhone?.id;
    if (!id) {
      remember({ tab: "devices" });
      alert(t("signIn"));
      return;
    }
    run(
      {
        op: "link",
        host: sides[i].host,
        phone: id,
        loc,
        mode,
        conflict: policy,
      },
      (v) => {
        url(v);
        if (layout.platform !== "web")
          openExternalUrl(v).catch((e) => alert(message(e)));
      },
    );
  }
  const from = sides[0].host,
    to = sides[1].host;
  const path = useQuery({
    queryKey: [...prefix, "route", from, to],
    enabled:
      tab === "files" &&
      !!computer(from)?.online &&
      !!computer(to)?.online &&
      from !== to,
    queryFn: async () => (await api({ op: "route", host: from, to })) as Route,
    retry: false,
    refetchInterval: 5000,
  });
  const conflictItems = policies.map((k) => ({ key: k, label: t(k) }));
  const sources = sides
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => s.names.length > 0);
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: c.surface0 }}
      contentContainerStyle={{
        padding: layout.compact ? 12 : 20,
        gap: 12,
        paddingBottom: 48,
      }}
    >
      <View style={{ ...wrap, gap: 10 }}>
        <Segmented
          role="tab"
          items={pages.map((p) => ({
            key: p,
            label: t(p),
            badge: p === "jobs" ? running.length : undefined,
          }))}
          value={tab}
          on={(p) => {
            remember({ tab: p });
            alert("");
            say("");
            url("");
          }}
        />
        <View style={flex} />
        {tab === "files" && path.data && (
          <View style={{ ...row, gap: 4 }}>
            <RouteTag route={path.data} />
            <Button
              ghost
              small
              icon="Gauge"
              on={() => {
                say(t("testing"));
                run({ op: "speed", host: from, to }, (v) =>
                  say(t("speed", { rate: fmt(v.rate) })),
                );
              }}
            >
              {t("testSpeed")}
            </Button>
          </View>
        )}
        <Button
          ghost
          icon="RefreshCw"
          label={t("refresh")}
          on={() => void cache.invalidateQueries({ queryKey: prefix })}
        />
      </View>
      {state.isPending && <T muted>{t("connecting")}</T>}
      {!!(warning || state.error || model?.issue) && (
        <Banner tone="danger">
          {warning || model?.issue || message(state.error)}
        </Banner>
      )}
      {!!toast && <Banner tone="success">{toast}</Banner>}
      {model && tab === "files" && (
        <>
          {path.error && <Banner tone="danger">{message(path.error)}</Banner>}
          {phones.length > 0 && (
            <View style={{ ...row, gap: 10 }}>
              <Ico name="Smartphone" size={14} />
              <T size="sm" muted>
                {t("phone")}
              </T>
              <Segmented
                small
                items={phones.map((d) => ({
                  key: d.id,
                  label: d.name + (d.online ? "" : t("phoneOffline")),
                }))}
                value={selectedPhone?.id ?? ""}
                on={(id) => {
                  remember({ phone: id });
                  url("");
                }}
              />
            </View>
          )}
          {!!mobileUrl && (
            <Card>
              <T weight="500">{t("link")}</T>
              <T size="sm" select code>
                {mobileUrl}
              </T>
              <View style={row}>
                <Button
                  small
                  icon="ExternalLink"
                  on={() =>
                    openExternalUrl(mobileUrl).catch((e) => alert(message(e)))
                  }
                >
                  {t("openLink")}
                </Button>
                <Button small ghost on={() => url("")}>
                  {t("hide")}
                </Button>
              </View>
            </Card>
          )}
          <View
            style={{
              flexDirection: layout.compact ? "column" : "row",
              gap: 12,
              alignItems: "stretch",
            }}
          >
            {sides.map((s, i) => (
              <Pane
                key={i}
                index={i}
                model={model}
                state={s}
                change={(p) => change(i, p)}
                chooseHost={(id) =>
                  remember(i === 0 ? { left: id } : { right: id })
                }
                run={run}
                listing={views[i].data}
                busy={views[i].isLoading}
                error={
                  s.host && !computer(s.host)?.online
                    ? t("offlineHint")
                    : views[i].error
                      ? message(views[i].error)
                      : ""
                }
                onDrop={(name) => send(1 - i, name)}
                mobile={(loc, mode) => mobile(i, loc, mode)}
                devices={() => remember({ tab: "devices" })}
                compact={layout.compact}
              />
            ))}
          </View>
          <View
            style={{
              ...wrap,
              gap: 12,
              paddingVertical: 10,
              paddingHorizontal: 12,
              borderRadius: 11,
              borderWidth: 1,
              borderColor: c.border,
              backgroundColor: c.surface1,
            }}
          >
            <View style={{ ...row, ...flex, minWidth: 220, gap: 10 }}>
              {sources.length === 1 ? (
                <Flow
                  model={model}
                  from={sides[sources[0].i]}
                  to={sides[1 - sources[0].i]}
                  fromList={views[sources[0].i].data}
                  toList={views[1 - sources[0].i].data}
                />
              ) : (
                <T size="sm" muted>
                  {sources.length ? "" : t("pick")}
                </T>
              )}
            </View>
            <View style={{ ...row, gap: 8 }}>
              <T size="sm" muted>
                {t("conflict")}
              </T>
              <Segmented
                small
                items={conflictItems}
                value={policy}
                on={(k) => remember({ conflict: k })}
              />
            </View>
            {(sources.length ? sources : [{ s: sides[0], i: 0 }]).map(
              ({ s, i }) => (
                <Button
                  key={i}
                  primary
                  icon={i ? "ArrowLeft" : "ArrowRight"}
                  disabled={!ready(i) || !s.names.length}
                  on={() => send(i)}
                >
                  {t("copyTo", {
                    name: computer(sides[1 - i].host)?.name ?? "…",
                  })}
                </Button>
              ),
            )}
          </View>
          {running.length > 0 && (
            <Group>
              {running.slice(0, 3).map((j) => (
                <Task key={j.id} j={j} model={model} run={run} />
              ))}
            </Group>
          )}
        </>
      )}
      {model && tab === "devices" && (
        <Devices
          model={model}
          run={run}
          hostId={host.id}
          services={services}
          rw={options.writable}
          remember={remember}
        />
      )}
      {model && tab === "jobs" && (
        <Jobs
          jobs={jobs}
          running={running}
          model={model}
          run={run}
          errors={others
            .map((r, i) =>
              r.error ? remote[i].name + " · " + message(r.error) : "",
            )
            .filter(Boolean)}
        />
      )}
    </ScrollView>
  );
}
function Flow({
  model,
  from,
  to,
  fromList,
  toList,
}: {
  model: Dashboard;
  from: PaneState;
  to: PaneState;
  fromList?: Listing;
  toList?: Listing;
}) {
  const t = useMessages();
  const dev = (id: string) => model.devices.find((d) => d.id === id);
  const picked = fromList?.entries.filter((e) => from.names.includes(e.name));
  const bytes =
    picked && picked.length === from.names.length && picked.every((e) => !e.dir)
      ? " · " + fmt(picked.reduce((n, e) => n + e.size, 0))
      : "";
  const place = (s: PaneState, list?: Listing) =>
    s.loc
      ? base(s.loc.path) ||
        base(list?.roots.find((r) => r.id === s.loc?.root)?.dir ?? "")
      : "—";
  return (
    <>
      <DeviceTile
        device={dev(from.host)}
        self={from.host === model.self}
        size={26}
      />
      <View style={{ minWidth: 0, flexShrink: 1 }}>
        <T weight="500" cut>
          {(from.names.length === 1
            ? t("countOne")
            : t("count", { count: from.names.length })) + bytes}
        </T>
        <T size="sm" muted cut>
          {dev(from.host)?.name} › {place(from, fromList)}
        </T>
      </View>
      <Ico name="ArrowRight" size={14} />
      <DeviceTile
        device={dev(to.host)}
        self={to.host === model.self}
        size={26}
      />
      <View style={{ minWidth: 0, flexShrink: 1 }}>
        <T weight="500" cut>
          {place(to, toList)}
        </T>
        <T size="sm" muted cut>
          {dev(to.host)?.name ?? t("choose")}
        </T>
      </View>
    </>
  );
}
const filters = ["all", "active", "done", "failed"] as const;
function Jobs({
  jobs,
  running,
  model,
  run,
  errors,
}: {
  jobs: Job[];
  running: Job[];
  model: Dashboard;
  run: Run;
  errors: string[];
}) {
  const t = useMessages();
  const [filter, pick] = useState<(typeof filters)[number]>("all");
  const [limit, show] = useState(50);
  const rate = running.reduce((n, j) => n + (j.speed || 0), 0);
  const history = jobs.filter((j) => !running.includes(j));
  const shown =
    filter === "active"
      ? running
      : filter === "done"
        ? jobs.filter((j) => j.status === "done")
        : filter === "failed"
          ? jobs.filter((j) => j.status === "failed")
          : history;
  const label = (k: (typeof filters)[number]) =>
    k === "all" ? t("all") : k === "active" ? t("active") : t(k);
  return (
    <View testID="transfer-jobs" style={{ gap: 16 }}>
      <View style={{ ...wrap, gap: 12 }}>
        <Segmented
          small
          items={filters.map((k) => ({ key: k, label: label(k) }))}
          value={filter}
          on={pick}
        />
        <View style={flex} />
        {running.length > 0 && (
          <T size="sm" muted>
            {t("activeCount", { count: running.length })}
            {rate > 0 ? " · " + t("totalSpeed", { rate: fmt(rate) }) : ""}
          </T>
        )}
      </View>
      {errors.map((e) => (
        <Banner key={e} tone="danger">
          {e}
        </Banner>
      ))}
      {!jobs.length ? (
        <Card>
          <T weight="500">{t("noJobs")}</T>
          <T size="sm" muted>
            {t("howToCopy")}
          </T>
        </Card>
      ) : (
        <>
          {filter === "all" && running.length > 0 && (
            <View style={{ gap: 10 }}>
              <Section title={t("active")} note={running.length} />
              <Group>
                {running.map((j) => (
                  <Task key={j.id} j={j} model={model} run={run} />
                ))}
              </Group>
            </View>
          )}
          {(filter !== "all" || shown.length > 0) && (
            <View style={{ gap: 10 }}>
              {filter === "all" && (
                <Section title={t("history")} note={shown.length} />
              )}
              {shown.length ? (
                <Group>
                  {shown.slice(0, limit).map((j) => (
                    <Task key={j.id} j={j} model={model} run={run} />
                  ))}
                </Group>
              ) : (
                <T size="sm" muted>
                  {t("nothingHere")}
                </T>
              )}
              {shown.length > limit && (
                <View style={{ alignItems: "center" }}>
                  <Button small on={() => show(limit + 50)}>
                    {t("more", { remaining: shown.length - limit })}
                  </Button>
                </View>
              )}
            </View>
          )}
        </>
      )}
    </View>
  );
}
function Task({ j, model, run }: { j: Job; model: Dashboard; run: Run }) {
  const t = useMessages();
  const { colors: c } = useTheme();
  const [copied, mark] = useState(false);
  const ratio = j.status === "done" ? 1 : j.size ? j.offset / j.size : 0;
  const dev = (id: string) => model.devices.find((d) => d.id === id);
  const action = (a: Extract<Command, { op: "action" }>["action"]) =>
    run({ op: "action", host: j.from, id: j.id, action: a });
  const active = !terminal(j.status) && j.status !== "checking";
  const live = active && j.status !== "failed";
  const path = j.route ?? dev(j.to)?.route;
  const slow = ["paused", "offline", "relay"].includes(j.status);
  // dest is the target entry itself. Show the folder it lands in and any new name.
  const folder = base(j.dest.path.split("/").slice(0, -1).join("/"));
  const final = base(j.result || j.dest.path);
  const renamed = final !== base(j.src.path) ? final : "";
  return (
    <View
      style={{ ...row, gap: 12, paddingVertical: 11, paddingHorizontal: 14 }}
    >
      <FileIcon name={j.src.path} dir={j.dir} size={30} />
      <View style={{ ...flex, gap: 4 }}>
        <View style={{ ...row, gap: 8 }}>
          <View style={{ flexShrink: 1, minWidth: 0 }}>
            <T weight="500" cut select>
              {base(j.src.path)}
            </T>
          </View>
          <View style={{ ...flex }}>
            <T size="sm" muted cut>
              {dev(j.from)?.name} → {dev(j.to)?.name}
              {folder ? " › " + folder : ""}
              {renamed ? " › " + renamed : ""}
            </T>
          </View>
          <T size="sm" muted>
            {live && !j.dir
              ? (100 * ratio).toFixed(0) + "%"
              : when(j.created, t)}
          </T>
        </View>
        {live && !j.dir && (
          <Bar ratio={ratio} color={slow ? c.statusWarning : undefined} />
        )}
        {j.status === "failed" ? (
          <T size="sm" color={c.statusDanger} select>
            {j.error || t("failed")}
          </T>
        ) : j.status === "done" ? (
          <View style={{ ...row, gap: 8 }}>
            {!j.dir && (
              <T size="sm" muted>
                {fmt(j.size)}
              </T>
            )}
            {j.sha ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("copySha")}
                onPress={() =>
                  void copyText?.(j.sha!).then(
                    () => mark(true),
                    () => {},
                  )
                }
                style={{
                  ...row,
                  gap: 4,
                  paddingHorizontal: 6,
                  paddingVertical: 1,
                  borderRadius: 5,
                  backgroundColor: alpha(c.statusSuccess, 0.1),
                  flexShrink: 1,
                }}
              >
                <Ico name="ShieldCheck" size={12} color={c.statusSuccess} />
                <T size="xs" color={c.statusSuccess} cut>
                  {copied
                    ? t("copied")
                    : t("verified") +
                      " · " +
                      j.sha.slice(0, 8) +
                      "…" +
                      j.sha.slice(-6)}
                </T>
              </Pressable>
            ) : (
              j.dir && (
                <T size="sm" muted>
                  {t("done")}
                </T>
              )
            )}
          </View>
        ) : (
          <View style={{ ...wrap, gap: 8 }}>
            <T size="sm" muted>
              {[
                !j.dir && fmt(j.offset) + " / " + fmt(j.size),
                j.status !== "sending" && t(j.status),
                j.status === "sending" &&
                  j.speed > 0 &&
                  fmt(j.speed) +
                    "/s · " +
                    t("eta", {
                      seconds: Math.ceil((j.size - j.offset) / j.speed),
                    }),
              ]
                .filter(Boolean)
                .join(" · ")}
            </T>
            {path && live && <RouteTag route={path} plain />}
          </View>
        )}
        {j.status === "relay" && (
          <Banner
            right={
              <Button small on={() => action("relay")}>
                {t("allowRelay")}
              </Button>
            }
          >
            {t("relayHint")}
          </Banner>
        )}
      </View>
      <View style={{ ...row, gap: 2 }}>
        {j.status === "done" && (
          <Ico name="CircleCheck" size={17} color={c.statusSuccess} />
        )}
        {j.status === "failed" && (
          <Button small icon="RotateCcw" on={() => action("retry")}>
            {t("retry")}
          </Button>
        )}
        {live &&
          (j.status === "paused" ? (
            <Button
              small
              icon="Play"
              label={t("resume")}
              on={() => action("resume")}
            />
          ) : (
            <Button
              small
              icon="Pause"
              label={t("pause")}
              on={() => action("pause")}
            />
          ))}
        {active && (
          <Button
            ghost
            small
            icon="X"
            label={t("cancel")}
            on={() => action("cancel")}
          />
        )}
      </View>
    </View>
  );
}
function Devices({
  model: m,
  rw,
  remember,
  services,
  hostId,
  run,
}: {
  model: Dashboard;
  run: Run;
  hostId: string;
  services: Map<string, QueryStatus>;
  rw: boolean;
  remember: Remember;
}) {
  const t = useMessages();
  const { colors: c } = useTheme();
  const self = m.devices.find((d) => m.self === d.id);
  const [dir, path] = useState("");
  const api = useRpc(transfer);
  const roots = useQuery({
    queryKey: ["paseo-transfer", hostId, "dir", "roots"],
    enabled: !!m.self,
    queryFn: async () => (await api({ op: "list", host: m.self })) as Listing,
    refetchInterval: 4000,
    retry: false,
  });
  const peers = m.devices
    .filter((d) => d.id !== m.self)
    .sort((a, b) => Number(b.online) - Number(a.online));
  return (
    <View
      style={{ gap: 20, width: "100%", maxWidth: 720, alignSelf: "center" }}
    >
      <Group>
        <View style={{ ...row, gap: 14, padding: 16 }}>
          <DeviceTile device={self} self size={44} />
          <View style={{ ...flex, gap: 3 }}>
            <T size="lg" weight="600">
              {self?.name || t("self")}
            </T>
            <T size="sm" muted select>
              {[
                self?.os,
                t("listener", { address: m.listen || t("waitTailscale") }),
              ]
                .filter(Boolean)
                .join(" · ")}
            </T>
          </View>
          <View
            style={{
              ...row,
              gap: 6,
              height: 24,
              paddingHorizontal: 10,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: c.border,
              backgroundColor: c.surface1,
            }}
          >
            <Dot color={m.listen ? c.statusSuccess : c.statusWarning} />
            <T size="sm">{m.listen ? t("serviceOn") : t("serviceWait")}</T>
          </View>
        </View>
      </Group>
      <View style={{ gap: 10 }}>
        <Section title={t("localFolders")} note={t("localNote")} />
        {roots.error && <Banner tone="danger">{message(roots.error)}</Banner>}
        <Group>
          {roots.data?.roots.map((r) => (
            <View
              key={r.id}
              style={{
                ...row,
                gap: 11,
                paddingVertical: 10,
                paddingHorizontal: 12,
              }}
            >
              <FileIcon name={r.dir} dir size={24} />
              <View style={flex}>
                <T weight="500" cut>
                  {base(r.dir)}
                </T>
                <View style={{ ...row, gap: 8 }}>
                  <View style={{ flexShrink: 1, minWidth: 0 }}>
                    <T size="sm" muted code cut select>
                      {r.dir}
                    </T>
                  </View>
                  <T size="sm" muted>
                    {r.free != null
                      ? t("space", { size: fmt(r.free) })
                      : t("folderUnavailable")}
                  </T>
                </View>
              </View>
              <Segmented
                small
                items={[
                  { key: "ro", label: t("readOnly") },
                  { key: "rw", label: t("readWrite") },
                ]}
                value={r.writable ? "rw" : "ro"}
                on={(k) =>
                  (k === "rw") !== r.writable &&
                  run({ op: "root", dir: r.dir, writable: k === "rw" })
                }
              />
              <Button
                ghost
                small
                icon="CircleMinus"
                label={t("revoke")}
                on={() => run({ op: "unroot", id: r.id })}
              />
            </View>
          ))}
          <View style={{ ...wrap, gap: 8, padding: 10 }}>
            <Field
              value={dir}
              on={path}
              placeholder={t("enterPath")}
              icon="FolderPlus"
            />
            <Segmented
              small
              items={[
                { key: "ro", label: t("readOnly") },
                { key: "rw", label: t("readWrite") },
              ]}
              value={rw ? "rw" : "ro"}
              on={(k) => remember({ writable: k === "rw" })}
            />
            <Button small ghost icon="House" on={() => path(m.home)}>
              {t("useHome")}
            </Button>
            <Button
              small
              disabled={!dir.trim()}
              icon="Plus"
              on={() =>
                run({ op: "root", dir: dir.trim(), writable: rw }, () => {
                  path("");
                })
              }
            >
              {t("share")}
            </Button>
          </View>
        </Group>
        <View style={{ gap: 4, paddingHorizontal: 4 }}>
          <T size="sm" muted>
            {t("sharing")}
          </T>
          <T size="sm" muted>
            {t("inherit")}
          </T>
          <T size="sm" muted>
            {t("protectedPaths")}
          </T>
        </View>
      </View>
      <View style={{ gap: 10 }}>
        <Section
          title={t("tailscale")}
          note={t("deviceCount", { count: peers.length })}
        />
        <Group>
          {peers.map((d) => {
            const svc =
              d.online && d.role === "computer"
                ? services.get(d.id)
                : undefined;
            const st = !d.online
              ? { color: c.foregroundMuted, text: t("disconnected") }
              : d.role === "blocked"
                ? { color: c.statusDanger, text: t("blocked") }
                : d.role !== "computer"
                  ? { color: c.statusSuccess, text: t("online") }
                  : svc === "success"
                    ? { color: c.statusSuccess, text: t("ready") }
                    : svc === "error"
                      ? { color: c.statusWarning, text: t("unreachable") }
                      : { color: c.foregroundMuted, text: t("pending") };
            return (
              <View
                key={d.id}
                style={{
                  ...row,
                  gap: 11,
                  paddingVertical: 10,
                  paddingHorizontal: 12,
                  opacity: d.online ? 1 : 0.6,
                }}
              >
                <DeviceTile device={d} />
                <View style={flex}>
                  <View style={{ ...row, gap: 6 }}>
                    <T weight="500" cut>
                      {d.name}
                    </T>
                    <View
                      style={{
                        paddingHorizontal: 6,
                        borderRadius: 4,
                        backgroundColor: c.surface2,
                      }}
                    >
                      <T size="xs" muted>
                        {d.role === "computer"
                          ? t("computer")
                          : d.role === "phone"
                            ? t("myPhone")
                            : d.role === "blocked"
                              ? t("blocked")
                              : t("other")}
                      </T>
                    </View>
                  </View>
                  <View style={{ ...row, gap: 8 }}>
                    <T size="sm" muted cut>
                      {d.os} · {d.ip}
                    </T>
                    {d.online && <RouteTag route={d.route} plain />}
                  </View>
                  {svc === "error" && (
                    <T size="xs" muted>
                      {t("unreachableHint")}
                    </T>
                  )}
                </View>
                <View style={{ ...row, gap: 6 }}>
                  <Dot color={st.color} />
                  <T size="sm" muted>
                    {st.text}
                  </T>
                </View>
                {d.role !== "other" && (
                  <Button
                    ghost
                    small
                    danger={d.role !== "blocked"}
                    on={() =>
                      run({
                        op: "block",
                        id: d.id,
                        blocked: d.role !== "blocked",
                      })
                    }
                  >
                    {d.role === "blocked" ? t("unblock") : t("block")}
                  </Button>
                )}
              </View>
            );
          })}
        </Group>
        <View style={{ paddingHorizontal: 4 }}>
          <T size="sm" muted>
            {t("discovery")}
          </T>
        </View>
      </View>
    </View>
  );
}
