import { useMessages } from "./messages";
import type { PluginScreenProps } from "@getpaseo/plugin/client";
import React, { createContext, useContext } from "react";
import { Text, Pressable, View, TextInput, type ViewStyle } from "react-native";
import { type Route } from "../shared/model";
export const Theme = createContext<PluginScreenProps["theme"]>(null!);
export const useTheme = () => useContext(Theme);
export const row: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
  gap: 7,
  flexWrap: "wrap",
};
export const flex: ViewStyle = { flex: 1, minWidth: 0 };
export function T({
  children,
  muted = false,
  bold = false,
  large = false,
  color,
  select = false,
  cut = false,
}: {
  children: React.ReactNode;
  muted?: boolean;
  bold?: boolean;
  large?: boolean;
  color?: string;
  select?: boolean;
  cut?: boolean;
}) {
  const { colors: c, fontSize: f } = useTheme();
  return (
    <Text
      selectable={select}
      numberOfLines={cut ? 1 : undefined}
      style={{
        color: color ?? (muted ? c.foregroundMuted : c.foreground),
        fontSize: large
          ? (f?.lg ?? 18)
          : muted
            ? (f?.sm ?? 12)
            : (f?.base ?? 14),
        fontWeight: bold ? "600" : "400",
        flexShrink: 1,
      }}
    >
      {children}
    </Text>
  );
}
export function Button({
  children,
  on,
  selected,
  tab = false,
  primary = selected ?? false,
  danger = false,
  disabled = false,
}: {
  children: React.ReactNode;
  on: () => void;
  primary?: boolean;
  selected?: boolean;
  tab?: boolean;
  danger?: boolean;
  disabled?: boolean;
}) {
  const { colors: c } = useTheme();
  return (
    <Pressable
      accessibilityRole={
        tab ? "tab" : selected === undefined ? "button" : "radio"
      }
      aria-selected={tab ? selected : undefined}
      aria-checked={tab ? undefined : selected}
      disabled={disabled}
      onPress={on}
      style={({ pressed }) => ({
        backgroundColor: primary ? c.accent : pressed ? c.border : c.surface2,
        borderRadius: 8,
        paddingVertical: 8,
        paddingHorizontal: 12,
        alignItems: "center",
        justifyContent: "center",
        opacity: disabled ? 0.42 : pressed ? 0.75 : 1,
      })}
    >
      <T
        bold
        color={
          primary ? c.accentForeground : danger ? c.statusDanger : c.foreground
        }
      >
        {children}
      </T>
    </Pressable>
  );
}
export function Card({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: ViewStyle;
}) {
  const { colors: c } = useTheme();
  return (
    <View
      style={[
        {
          backgroundColor: c.surface1,
          borderWidth: 1,
          borderColor: c.border,
          borderRadius: 14,
          padding: 15,
          gap: 12,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}
export function Field({
  value,
  on,
  placeholder,
}: {
  value: string;
  on: (v: string) => void;
  placeholder: string;
}) {
  const { colors: c, fontSize: f } = useTheme();
  return (
    <TextInput
      autoCorrect={false}
      autoCapitalize="none"
      value={value}
      onChangeText={on}
      placeholder={placeholder}
      placeholderTextColor={c.foregroundMuted}
      style={{
        backgroundColor: c.surface0,
        color: c.foreground,
        fontSize: f?.base ?? 14,
        borderColor: c.border,
        borderWidth: 1,
        borderRadius: 8,
        minWidth: 125,
        flexGrow: 1,
        paddingHorizontal: 12,
        paddingVertical: 9,
      }}
    />
  );
}
export function RouteTag({ route: r }: { route: Route }) {
  const { colors: c } = useTheme();
  const t = useMessages();
  const fast = r.kind === "lan" || r.kind === "p2p";
  return (
    <View style={row}>
      <T bold color={fast ? c.statusSuccess : c.statusWarning}>
        ● {t(r.kind === "offline" ? "disconnected" : r.kind)}
      </T>
      {r.rtt != null && <T muted>{r.rtt} ms</T>}
      <T muted cut>
        {r.endpoint}
      </T>
    </View>
  );
}
