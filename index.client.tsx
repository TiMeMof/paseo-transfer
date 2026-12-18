import { messages, useMessages } from "./client/messages";
import type {
  PluginClientContext,
  PluginSidebarItemProps,
} from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { Transfer } from "./client/transfer";
function Item({ currentScreen, openScreen }: PluginSidebarItemProps) {
  const t = useMessages();
  return (
    <SidebarRow
      icon="ArrowLeftRight"
      label={t("title")}
      active={currentScreen?.screenId === "transfer"}
      onPress={() => openScreen({ screenId: "transfer" })}
    />
  );
}
export default function contribute(client: PluginClientContext) {
  const off = client.addScreen({
    id: "transfer",
    title: messages.message("title"),
    Component: Transfer,
  });
  const remove = client.addSidebarHeaderItem({
    id: "transfer",
    title: messages.message("title"),
    Component: Item,
  });
  return () => {
    remove();
    off();
  };
}
