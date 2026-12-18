import { useMessages } from "./messages";
import React, { useState, useEffect } from "react";
import { View, ScrollView } from "react-native";
import {
  useRpc,
  openExternalUrl,
  type PluginScreenProps,
} from "@getpaseo/plugin/client";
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
  Button,
  Card,
  Field,
  RouteTag,
  flex,
  row,
  useTheme,
} from "./ui";
import { Pane, type Run, type PaneState } from "./pane";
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
  const [limit, show] = useState(50);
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
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: c.surface0 }}
      contentContainerStyle={{
        padding: layout.compact ? 12 : 22,
        gap: 14,
        paddingBottom: 55,
      }}
    >
      <View style={row}>
        {pages.map((p) => (
          <Button
            key={p}
            tab
            selected={p === tab}
            on={() => {
              remember({ tab: p });
              alert("");
              say("");
              url("");
            }}
          >
            {t(p)}
            {p === "jobs" && running.length ? "  " + running.length : ""}
          </Button>
        ))}
        <View style={flex} />
        <Button on={() => void cache.invalidateQueries({ queryKey: prefix })}>
          {t("refresh")}
        </Button>
      </View>
      {state.isPending && <T muted>{t("connecting")}</T>}
      {!!(warning || state.error || model?.issue) && (
        <T color={c.statusDanger} select>
          {warning || model?.issue || message(state.error)}
        </T>
      )}
      {!!toast && <T color={c.statusSuccess}>{toast}</T>}
      {model && tab === "files" && (
        <>
          {path.error && <T color={c.statusDanger}>{message(path.error)}</T>}
          {path.data && (
            <View style={row}>
              <RouteTag route={path.data} />
              <View style={flex} />
              <Button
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
          {phones.length > 0 && (
            <View style={row}>
              <T muted>{t("phone")}</T>
              {phones.map((d) => (
                <Button
                  key={d.id}
                  on={() => {
                    remember({ phone: d.id });
                    url("");
                  }}
                  selected={d.id === selectedPhone?.id}
                >
                  {d.name}
                  {d.online ? "" : t("phoneOffline")}
                </Button>
              ))}
            </View>
          )}
          {!!mobileUrl && (
            <Card>
              <T bold>{t("link")}</T>
              <T select>{mobileUrl}</T>
              <View style={row}>
                <Button
                  on={() =>
                    openExternalUrl(mobileUrl).catch((e) => alert(message(e)))
                  }
                >
                  {t("openLink")}
                </Button>
                <Button on={() => url("")}>{t("hide")}</Button>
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
          <View style={row}>
            <T muted>{t("conflict")}</T>
            {policies.map((k) => (
              <Button
                key={k}
                on={() => remember({ conflict: k })}
                selected={k === policy}
              >
                {t(k)}
              </Button>
            ))}
            <View style={flex} />
            {sides.map((s, i) => (
              <Button
                key={i}
                disabled={!ready(i) || !s.names.length}
                primary
                on={() => send(i)}
              >
                {i ? t("copyLeft") : t("copyRight")}
              </Button>
            ))}
          </View>
          {running.length > 0 && (
            <T bold>
              {t("active")} · {running.length}
            </T>
          )}
          {running.slice(0, 3).map((j) => (
            <Task key={j.id} j={j} model={model} run={run} />
          ))}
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
        <View testID="transfer-jobs" style={{ gap: 14 }}>
          {others.map((r, i) =>
            r.error ? (
              <T key={i} color={c.statusDanger}>
                {remote[i].name} · {message(r.error)}
              </T>
            ) : null,
          )}
          {!jobs.length && (
            <Card>
              <T bold>{t("noJobs")}</T>
              <T muted>{t("howToCopy")}</T>
            </Card>
          )}
          {jobs.slice(0, limit).map((j) => (
            <Task key={j.id} j={j} model={model} run={run} />
          ))}
          {jobs.length > limit && (
            <Button on={() => show(limit + 50)}>
              {t("more", { remaining: jobs.length - limit })}
            </Button>
          )}
        </View>
      )}
    </ScrollView>
  );
}
function Task({ j, model, run }: { j: Job; model: Dashboard; run: Run }) {
  const t = useMessages();
  const { colors: c } = useTheme();
  const ratio = j.status === "done" ? 1 : j.size ? j.offset / j.size : 0;
  const dev = (id: string) => model.devices.find((d) => d.id === id);
  const action = (a: Extract<Command, { op: "action" }>["action"]) =>
    run({ op: "action", host: j.from, id: j.id, action: a });
  const active = !terminal(j.status) && j.status !== "checking";
  const path = j.route ?? dev(j.to)?.route;
  return (
    <Card>
      <View style={row}>
        <View style={flex}>
          <T bold cut>
            {j.src.path}
          </T>
        </View>
        <T
          color={
            j.status === "failed"
              ? c.statusDanger
              : j.status === "done"
                ? c.statusSuccess
                : c.foreground
          }
        >
          {t(j.status)}
        </T>
      </View>
      <T muted cut>
        {dev(j.from)?.name} → {dev(j.to)?.name} / {j.result || j.dest.path}
      </T>
      {!j.dir && (
        <>
          <View
            style={{ height: 5, borderRadius: 4, backgroundColor: c.border }}
          >
            <View
              style={{
                height: 5,
                borderRadius: 4,
                width: (ratio * 100 + "%") as any,
                backgroundColor: c.accent,
              }}
            />
          </View>
          <View style={row}>
            <T bold>{(100 * ratio).toFixed(1)}%</T>
            <T muted>
              {fmt(j.offset)} / {fmt(j.size)}
            </T>
            {j.speed > 0 && (
              <T muted>
                {fmt(j.speed)}/s ·{" "}
                {t("eta", {
                  seconds: Math.ceil((j.size - j.offset) / j.speed),
                })}
              </T>
            )}
          </View>
        </>
      )}
      {j.sha && (
        <T muted select>
          {t("verified")} · {j.sha}
        </T>
      )}
      {j.error && (
        <T select color={c.statusDanger}>
          {j.error}
        </T>
      )}
      {active && (
        <View style={row}>
          {path && <RouteTag route={path} />}
          <View style={flex} />
          {j.status === "failed" ? (
            <Button on={() => action("retry")}>{t("retry")}</Button>
          ) : j.status === "paused" ? (
            <Button on={() => action("resume")}>{t("resume")}</Button>
          ) : (
            <Button on={() => action("pause")}>{t("pause")}</Button>
          )}
          {j.status === "relay" && (
            <Button on={() => action("relay")}>{t("allowRelay")}</Button>
          )}
          <Button danger on={() => action("cancel")}>
            {t("cancel")}
          </Button>
        </View>
      )}
    </Card>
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
  return (
    <>
      <Card>
        <T large bold>
          {self?.name || t("self")} · {self?.os}
        </T>
        <T muted select>
          {t("listener", { address: m.listen || t("waitTailscale") })}
        </T>
        <View style={row}>
          <View style={flex}>
            <T bold>{t("localFolders")}</T>
          </View>
          <Button on={() => path(m.home)}>{t("useHome")}</Button>
        </View>
        {roots.error && <T color={c.statusDanger}>{message(roots.error)}</T>}
        {roots.data?.roots.map((r) => (
          <View style={row} key={r.id}>
            <View style={flex}>
              <T select>{r.dir}</T>
              <T muted>
                {r.free != null
                  ? t("space", { size: fmt(r.free) })
                  : t("folderUnavailable")}
              </T>
            </View>
            <Button
              on={() => run({ op: "root", dir: r.dir, writable: !r.writable })}
            >
              {r.writable ? t("readWrite") : t("readOnly")} · {t("toggle")}
            </Button>
            <Button danger on={() => run({ op: "unroot", id: r.id })}>
              {t("revoke")}
            </Button>
          </View>
        ))}
        <View style={row}>
          <Field value={dir} on={path} placeholder={t("enterPath")} />
          <Button on={() => remember({ writable: !rw })}>
            {rw ? t("readWrite") : t("readOnly")}
          </Button>
          <Button
            disabled={!dir.trim()}
            primary
            on={() =>
              run({ op: "root", dir: dir.trim(), writable: rw }, () => {
                path("");
              })
            }
          >
            {t("share")}
          </Button>
        </View>
        <T muted>{t("sharing")}</T>
        <T muted>{t("inherit")}</T>
        <T muted>{t("protectedPaths")}</T>
      </Card>
      <T large bold>
        {t("tailscale")}
      </T>
      <T muted>{t("discovery")}</T>
      {m.devices
        .filter((d) => d.id !== m.self)
        .sort((a, b) => Number(b.online) - Number(a.online))
        .map((d) => (
          <Card key={d.id}>
            <View style={row}>
              <T bold>{d.name}</T>
              <T muted>
                {d.os} · {d.ip}
              </T>
              <View style={flex} />
              <T color={d.online ? c.statusSuccess : c.foregroundMuted}>
                {d.online ? t("connected") : t("disconnected")}
              </T>
            </View>
            {d.online && <RouteTag route={d.route} />}
            {d.online && d.role === "computer" && (
              <T muted>
                {services.get(d.id) === "success"
                  ? t("ready")
                  : services.get(d.id) === "error"
                    ? t("unreachable")
                    : t("pending")}
              </T>
            )}
            <View style={row}>
              <T muted>
                {d.role === "computer"
                  ? t("computer")
                  : d.role === "phone"
                    ? t("myPhone")
                    : d.role === "blocked"
                      ? t("blocked")
                      : t("other")}
              </T>
              {d.role !== "other" && (
                <Button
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
          </Card>
        ))}
    </>
  );
}
