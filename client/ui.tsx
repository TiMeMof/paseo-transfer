import { useMessages } from "./messages";
import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import React, { createContext, useContext } from "react";
import {
  Text,
  Pressable,
  View,
  TextInput,
  type ViewStyle,
  type TextStyle,
} from "react-native";
import { type Device, type Route } from "../shared/model";
export const Theme = createContext<PluginScreenProps["theme"]>(null!);
export const useTheme = () => useContext(Theme);
export const row: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
  gap: 8,
};
export const wrap: ViewStyle = { ...row, flexWrap: "wrap" };
export const flex: ViewStyle = { flex: 1, minWidth: 0 };
export const mono = "Menlo, Consolas, ui-monospace, monospace";

/** Mixes a theme color with transparency. Unknown formats come back unchanged. */
export function alpha(color: string, a: number) {
  const hex = /^#([0-9a-f]{3,8})$/i.exec(color.trim())?.[1];
  let rgb: number[] | undefined;
  if (hex && (hex.length === 3 || hex.length === 4))
    rgb = [0, 1, 2].map((i) => parseInt(hex[i] + hex[i], 16));
  else if (hex && (hex.length === 6 || hex.length === 8))
    rgb = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  else {
    const m = /^rgba?\(([^)]+)\)$/i.exec(color.trim());
    if (m)
      rgb = m[1]
        .split(",")
        .slice(0, 3)
        .map((v) => parseFloat(v));
  }
  if (!rgb || rgb.some((v) => !Number.isFinite(v))) return color;
  return `rgba(${rgb.join(", ")}, ${a})`;
}
function luminance(color: string) {
  const m = /rgba\(([^)]+)\)/.exec(alpha(color, 1));
  if (!m) return 1;
  const [r, g, b] = m[1].split(",").map((v) => parseFloat(v) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function useDark() {
  return luminance(useTheme().colors.surface0) < 0.4;
}

export function T({
  children,
  muted = false,
  weight = "400",
  size = "base",
  color,
  select = false,
  cut = false,
  code = false,
  style,
}: {
  children: React.ReactNode;
  muted?: boolean;
  weight?: "400" | "500" | "600";
  size?: "xs" | "sm" | "base" | "lg";
  color?: string;
  select?: boolean;
  cut?: boolean;
  code?: boolean;
  style?: TextStyle;
}) {
  const { colors: c, fontSize: f } = useTheme();
  const base = f?.base ?? 14;
  const px = {
    xs: (f?.sm ?? 12) - 1,
    sm: f?.sm ?? 12,
    base: base - 1,
    lg: f?.lg ?? 17,
  }[size];
  return (
    <Text
      selectable={select}
      numberOfLines={cut ? 1 : undefined}
      style={[
        {
          color: color ?? (muted ? c.foregroundMuted : c.foreground),
          fontSize: code ? px - 1 : px,
          fontWeight: weight,
          flexShrink: 1,
          fontFamily: code ? mono : undefined,
          fontVariant: ["tabular-nums"],
        },
        style,
      ]}
    >
      {children}
    </Text>
  );
}

/** A Lucide icon from the host. Older apps without the Icon export draw nothing. */
export function Ico({
  name,
  svg,
  size = 15,
  color,
}: {
  name?: string;
  svg?: string;
  size?: number;
  color?: string;
}) {
  const fg = useTheme().colors.foregroundMuted;
  if (Icon == null) return <View style={{ width: size, height: size }} />;
  return svg ? (
    <Icon icon={{ svg }} size={size} color={color ?? fg} />
  ) : (
    <Icon name={name!} size={size} color={color ?? fg} />
  );
}

export function Button({
  children,
  on,
  icon,
  label,
  selected,
  primary = false,
  danger = false,
  ghost = false,
  small = false,
  disabled = false,
}: {
  children?: React.ReactNode;
  on: () => void;
  icon?: string;
  label?: string;
  selected?: boolean;
  primary?: boolean;
  danger?: boolean;
  ghost?: boolean;
  small?: boolean;
  disabled?: boolean;
}) {
  const { colors: c } = useTheme();
  const fg = primary
    ? c.accentForeground
    : danger
      ? c.statusDanger
      : ghost
        ? c.foregroundMuted
        : c.foreground;
  const only = !children;
  const h = primary ? 30 : small ? 24 : 26;
  return (
    <Pressable
      accessibilityRole={selected === undefined ? "button" : "radio"}
      accessibilityLabel={label}
      aria-checked={selected}
      disabled={disabled}
      onPress={on}
      style={({
        pressed,
        hovered,
      }: {
        pressed: boolean;
        hovered?: boolean;
      }) => ({
        ...row,
        gap: 6,
        height: h,
        minWidth: only ? h : undefined,
        paddingHorizontal: only ? 0 : primary ? 14 : 10,
        borderRadius: 7,
        justifyContent: "center",
        backgroundColor: primary
          ? c.accent
          : ghost
            ? hovered || pressed
              ? c.surface2
              : "transparent"
            : c.surface0,
        borderWidth: primary || ghost ? 0 : 1,
        borderColor: c.border,
        opacity: disabled ? 0.4 : pressed ? 0.7 : 1,
      })}
    >
      {icon && <Ico name={icon} size={small ? 13 : 15} color={fg} />}
      {!!children && (
        <T
          size={small ? "sm" : "base"}
          weight={primary ? "500" : "400"}
          color={fg}
        >
          {children}
        </T>
      )}
    </Pressable>
  );
}

/** macOS-style segmented control. */
export function Segmented<K extends string>({
  items,
  value,
  on,
  role = "radio",
  small = false,
}: {
  items: { key: K; label: string; badge?: number }[];
  value: K;
  on: (k: K) => void;
  role?: "tab" | "radio";
  small?: boolean;
}) {
  const { colors: c } = useTheme();
  const dark = useDark();
  return (
    <View
      accessibilityRole={role === "tab" ? "tablist" : "radiogroup"}
      style={{
        flexDirection: "row",
        backgroundColor: c.surface2,
        borderRadius: 8,
        padding: 2,
        gap: 1,
        alignSelf: "flex-start",
      }}
    >
      {items.map((it) => {
        const on_ = it.key === value;
        return (
          <Pressable
            key={it.key}
            accessibilityRole={role}
            aria-selected={role === "tab" ? on_ : undefined}
            aria-checked={role === "radio" ? on_ : undefined}
            accessibilityLabel={it.label}
            onPress={() => on(it.key)}
            style={{
              ...row,
              gap: 6,
              height: small ? 22 : 24,
              paddingHorizontal: small ? 10 : 14,
              borderRadius: 6,
              backgroundColor: on_
                ? dark
                  ? c.border
                  : c.surface0
                : "transparent",
              shadowColor: "#000",
              shadowOpacity: on_ && !dark ? 0.12 : 0,
              shadowRadius: 1.5,
              shadowOffset: { width: 0, height: 0.5 },
            }}
          >
            <T
              size={small ? "sm" : "base"}
              weight={on_ ? "500" : "400"}
              color={on_ ? c.foreground : c.foregroundMuted}
            >
              {it.label}
            </T>
            {!!it.badge && (
              <View
                style={{
                  minWidth: 16,
                  height: 16,
                  paddingHorizontal: 4,
                  borderRadius: 8,
                  backgroundColor: c.accent,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <T size="xs" weight="500" color={c.accentForeground}>
                  {it.badge}
                </T>
              </View>
            )}
          </Pressable>
        );
      })}
    </View>
  );
}

/** A raised, rounded container. Rows inside are separated by hairlines. */
export function Group({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: ViewStyle;
}) {
  const { colors: c } = useTheme();
  const items = React.Children.toArray(children).filter(Boolean);
  return (
    <View
      style={[
        {
          backgroundColor: c.surface0,
          borderWidth: 1,
          borderColor: c.border,
          borderRadius: 11,
          overflow: "hidden",
          shadowColor: "#000",
          shadowOpacity: 0.05,
          shadowRadius: 8,
          shadowOffset: { width: 0, height: 2 },
        },
        style,
      ]}
    >
      {items.map((child, i) => (
        <View
          key={i}
          style={i ? { borderTopWidth: 1, borderColor: c.border } : undefined}
        >
          {child}
        </View>
      ))}
    </View>
  );
}
export function Section({
  title,
  note,
  right,
}: {
  title: string;
  note?: React.ReactNode;
  right?: React.ReactNode;
}) {
  const { colors: c } = useTheme();
  return (
    <View style={{ ...row, paddingHorizontal: 4, marginBottom: -4 }}>
      <T size="sm" weight="600" color={c.foreground}>
        {title}
      </T>
      {note != null && (
        <T size="sm" muted>
          {note}
        </T>
      )}
      <View style={flex} />
      {right}
    </View>
  );
}
export function Card({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: ViewStyle;
}) {
  return (
    <Group style={style}>
      <View style={{ padding: 14, gap: 10 }}>{children}</View>
    </Group>
  );
}
export function Banner({
  children,
  tone = "warning",
  right,
}: {
  children: React.ReactNode;
  tone?: "warning" | "danger" | "success";
  right?: React.ReactNode;
}) {
  const { colors: c } = useTheme();
  const color =
    tone === "danger"
      ? c.statusDanger
      : tone === "success"
        ? c.statusSuccess
        : c.statusWarning;
  return (
    <View
      style={{
        ...row,
        paddingVertical: 6,
        paddingHorizontal: 10,
        borderRadius: 7,
        backgroundColor: alpha(color, 0.1),
      }}
    >
      <View style={flex}>
        <T size="sm" select color={tone === "warning" ? c.foreground : color}>
          {children}
        </T>
      </View>
      {right}
    </View>
  );
}
export function Field({
  value,
  on,
  placeholder,
  icon,
  width,
}: {
  value: string;
  on: (v: string) => void;
  placeholder: string;
  icon?: string;
  width?: number;
}) {
  const { colors: c, fontSize: f } = useTheme();
  return (
    <View
      style={{
        ...row,
        gap: 6,
        height: 26,
        paddingHorizontal: 8,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: c.border,
        backgroundColor: c.surface0,
        width,
        flexGrow: width ? 0 : 1,
        flexShrink: 1,
        minWidth: 90,
      }}
    >
      {icon && <Ico name={icon} size={12} />}
      <TextInput
        autoCorrect={false}
        autoCapitalize="none"
        value={value}
        onChangeText={on}
        placeholder={placeholder}
        placeholderTextColor={c.foregroundMuted}
        style={{
          flex: 1,
          minWidth: 0,
          color: c.foreground,
          fontSize: (f?.sm ?? 12) + 0.5,
          paddingVertical: 0,
          outlineStyle: "none" as "solid",
        }}
      />
    </View>
  );
}
export function Dot({ color }: { color: string }) {
  return (
    <View
      style={{
        width: 11,
        height: 11,
        borderRadius: 5.5,
        backgroundColor: alpha(color, 0.22),
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <View
        style={{
          width: 7,
          height: 7,
          borderRadius: 3.5,
          backgroundColor: color,
        }}
      />
    </View>
  );
}
export function Bar({ ratio, color }: { ratio: number; color?: string }) {
  const { colors: c } = useTheme();
  return (
    <View
      style={{
        height: 4,
        borderRadius: 2,
        backgroundColor: c.surface2,
        overflow: "hidden",
      }}
    >
      <View
        style={{
          height: 4,
          borderRadius: 2,
          width: (Math.max(0, Math.min(1, ratio)) * 100 + "%") as any,
          backgroundColor: color ?? c.accent,
        }}
      />
    </View>
  );
}
export function routeFast(r: Route) {
  return r.kind === "lan" || r.kind === "p2p";
}
export function RouteTag({
  route: r,
  plain = false,
}: {
  route: Route;
  plain?: boolean;
}) {
  const { colors: c } = useTheme();
  const t = useMessages();
  const color =
    r.kind === "offline" || r.kind === "waiting"
      ? c.foregroundMuted
      : routeFast(r)
        ? c.statusSuccess
        : c.statusWarning;
  const body = (
    <>
      <Dot color={color} />
      <T size="sm" color={plain ? c.foregroundMuted : c.foreground}>
        {t(r.kind === "offline" ? "disconnected" : r.kind)}
      </T>
      {r.rtt != null && (
        <T size="sm" muted>
          {r.rtt} ms
        </T>
      )}
    </>
  );
  if (plain) return <View style={{ ...row, gap: 6 }}>{body}</View>;
  return (
    <View
      style={{
        ...row,
        gap: 6,
        height: 26,
        paddingHorizontal: 10,
        borderRadius: 13,
        borderWidth: 1,
        borderColor: c.border,
        backgroundColor: c.surface1,
      }}
    >
      {body}
    </View>
  );
}

const hues = {
  green: ["#23864f", "#4cbb80"],
  blue: ["#3b78d0", "#79a9ee"],
  indigo: ["#5468d4", "#8d9cf0"],
  purple: ["#7a5fd6", "#a690f0"],
  orange: ["#cf7a1c", "#eba54f"],
  gray: ["#8e8e93", "#7c7c82"],
} as const;
/** Picks an icon and tint for a device from its role and operating system. */
export function look(d: Device | undefined, self: boolean) {
  const os = d?.os.toLowerCase() ?? "";
  const icon =
    d?.role === "phone" || /ios|android/.test(os)
      ? "Smartphone"
      : /mac|darwin/.test(os)
        ? "Laptop"
        : /linux/.test(os) && !self
          ? "Server"
          : "Monitor";
  const hue: keyof typeof hues =
    !d || !d.online
      ? "gray"
      : self
        ? "green"
        : icon === "Smartphone"
          ? "purple"
          : icon === "Laptop"
            ? "blue"
            : icon === "Server"
              ? "orange"
              : "indigo";
  return { icon, hue };
}
export function DeviceTile({
  device,
  self = false,
  size = 30,
}: {
  device?: Device;
  self?: boolean;
  size?: number;
}) {
  const { colors: c } = useTheme();
  const dark = useDark();
  const { icon, hue } = look(device, self);
  const color = hues[hue][dark ? 1 : 0];
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.26),
        alignItems: "center",
        justifyContent: "center",
        borderWidth: 1,
        borderColor: alpha(color, 0.42),
        backgroundColor: alpha(color, dark ? 0.1 : 0.06),
      }}
    >
      <Ico name={icon} size={Math.round(size * 0.5)} color={color} />
      {!device && (
        <View style={{ position: "absolute" }}>
          <Ico name="Plus" size={10} color={c.foregroundMuted} />
        </View>
      )}
    </View>
  );
}

const kinds: [RegExp, string, string | null][] = [
  [/^(pdf)$/, "#e5534b", "PDF"],
  [/^(csv|xls|xlsx|numbers|tsv)$/, "#2f9e63", null],
  [/^(doc|docx|pages|rtf|txt|md|odt)$/, "#3b78d0", null],
  [/^(ppt|pptx|key|odp)$/, "#d9822b", null],
  [/^(zip|rar|7z|tar|gz|tgz|bz2|xz|dmg|iso)$/, "#8a7560", null],
  [/^(mp3|wav|flac|m4a|aac|ogg)$/, "#d9548a", null],
  [/^(mp4|mov|mkv|avi|webm|m4v)$/, "#7a5fd6", null],
  [
    /^(js|ts|tsx|jsx|py|go|rs|c|cpp|h|java|json|yaml|yml|toml|sh|html|css)$/,
    "#5b6b84",
    null,
  ],
];
const images = /^(png|jpe?g|gif|webp|heic|heif|bmp|tiff?|svg|avif)$/;
const folderSvg =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><path d="M1.5 5a1.6 1.6 0 0 1 1.6-1.6h4.1c.45 0 .87.2 1.17.53l1 1.07h7.5a1.6 1.6 0 0 1 1.6 1.6V8H1.5z" fill="#4f9be6"/><rect x="1.5" y="6.6" width="17" height="10.2" rx="1.6" fill="#7cbcf4"/><rect x="1.5" y="6.6" width="17" height="0.8" rx="0.4" fill="#a9d4fa"/></svg>';
const imageSvg =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><rect x="2" y="3" width="16" height="14" rx="2" fill="#8cc4ee"/><circle cx="13.6" cy="7" r="1.7" fill="#ffd27a"/><path d="M2 13.2l4.2-3.6 3.6 3 3-2.4L18 14.4V15a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z" fill="#3f9b6e"/><rect x="2.3" y="3.3" width="15.4" height="13.4" rx="1.8" fill="none" stroke="#000" stroke-opacity="0.1" stroke-width="0.6"/></svg>';
function docSvg(color: string, label: string) {
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><path d="M4.5 1.8h7.4l3.6 3.6v12a1 1 0 0 1-1 1h-10a1 1 0 0 1-1-1V2.8a1 1 0 0 1 1-1z" fill="#ffffff" stroke="#c4c4c8" stroke-width="0.7"/><path d="M11.9 1.8v2.6a1 1 0 0 0 1 1h2.6" fill="#ececef" stroke="#c4c4c8" stroke-width="0.7"/>' +
    (label
      ? `<rect x="5" y="11.3" width="10" height="4.4" rx="0.9" fill="${color}"/><text x="10" y="14.7" text-anchor="middle" font-size="3.2" font-weight="700" fill="#ffffff" font-family="Helvetica, Arial, sans-serif">${label}</text>`
      : `<rect x="6" y="8" width="8" height="1" rx="0.5" fill="${color}" opacity="0.55"/><rect x="6" y="10.5" width="8" height="1" rx="0.5" fill="${color}" opacity="0.55"/><rect x="6" y="13" width="5" height="1" rx="0.5" fill="${color}" opacity="0.55"/>`) +
    "</svg>"
  );
}
const svgs = new Map<string, string>();
/** A colored Finder-style icon for a file or folder name. */
export function FileIcon({
  name,
  dir,
  size = 20,
}: {
  name: string;
  dir: boolean;
  size?: number;
}) {
  const ext = dir
    ? ""
    : (/\.([a-z0-9]+)$/i.exec(name)?.[1] ?? "").toLowerCase();
  const key = dir ? "/" : images.test(ext) ? "img" : ext;
  let svg = svgs.get(key);
  if (!svg) {
    if (dir) svg = folderSvg;
    else if (key === "img") svg = imageSvg;
    else {
      const k = kinds.find(([re]) => re.test(ext));
      const label = (
        k?.[2] ?? (ext.length <= 4 ? ext.toUpperCase() : "")
      ).replace(/[^A-Z0-9]/g, "");
      svg = docSvg(k?.[1] ?? "#8e8e93", label);
    }
    svgs.set(key, svg);
  }
  return <Ico svg={svg} size={size} />;
}
