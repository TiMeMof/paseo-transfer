import { Platform } from "react-native";
type Ev = {
  dataTransfer: {
    types: readonly string[];
    setData(k: string, s: string): void;
    getData(k: string): string;
  };
  preventDefault(): void;
};
type Elem = {
  draggable: boolean;
  ondragstart: ((e: Ev) => void) | null;
  ondragover: ((e: Ev) => void) | null;
  ondrop: ((e: Ev) => void) | null;
};
const key = "application/x-paseo-transfer";
export function drag(node: unknown, side: number, name: string) {
  if (Platform.OS !== "web" || !node) return;
  const el = node as Elem;
  el.draggable = true;
  el.ondragstart = (e) => {
    e.dataTransfer.setData(key, JSON.stringify({ side, name }));
  };
}
export function drop(
  node: unknown,
  side: number,
  send: (name: string) => void,
) {
  if (Platform.OS !== "web" || !node) return;
  const el = node as Elem;
  el.ondragover = (e) => {
    if (e.dataTransfer.types.includes(key)) e.preventDefault();
  };
  el.ondrop = (e) => {
    if (!e.dataTransfer.types.includes(key)) return;
    e.preventDefault();
    const data = JSON.parse(e.dataTransfer.getData(key));
    if (data.side !== side) send(data.name);
  };
}
