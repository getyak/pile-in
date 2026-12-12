import { RoomAvatar } from "../components/RoomAvatar";
import { useState } from "react";
import { FlatList, Pressable, Text, View } from "react-native";
import type { ChatRow, InboxFilter } from "@agentstudio/core";
import { Badge, Button, Empty, ScreenHeader } from "../components/ui";
import { useNow, useStore, useVersion } from "../lib/hooks";
import { agentActivity, badgeText, formatTime, rowPreview } from "../lib/logic";
import { tid } from "../lib/testProps";
import { font, makeStyles, space } from "../lib/theme";
import { useWorkspace } from "../lib/workspace";

const FILTERS: { id: InboxFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "people", label: "People" },
  { id: "agents", label: "Agents" },
];

export function InboxScreen() {
  const s = useStyles();
  const { rt, openRoom, goTab } = useWorkspace();
  const [filter, setFilter] = useState<InboxFilter>("all");
  const rows = useStore(rt.inbox.rows);
  useVersion(rt.matrix);
  const visible = rt.inbox.filtered(filter);
  const sync = rt.matrix.getSyncStatus();
  const now = useNow(60_000);

  return (
    <View style={s.root}>
      <ScreenHeader title="Inbox" />
      <View style={s.segmented} accessibilityRole="tablist">
        {FILTERS.map((f) => (
          <Pressable
            key={f.id}
            testID={`inbox-filter-${f.id}`}
            accessibilityRole="tab"
            accessibilityState={{ selected: filter === f.id }}
            style={({ pressed }) => [s.segment, filter === f.id && s.segmentOn, pressed && s.rowPressed]}
            onPress={() => setFilter(f.id)}
          >
            <Text style={[s.segmentText, filter === f.id && s.segmentTextOn]}>{f.label}</Text>
          </Pressable>
        ))}
      </View>
      {sync === "error" && (
        <Text accessibilityRole="alert" style={s.reconnecting}>Can’t sync chats. Reconnecting…</Text>
      )}
      {rows.length === 0 && (sync === "starting" || sync === "stopped") && (
        <Text style={s.loading}>Loading chats…</Text>
      )}
      {rows.length === 0 && sync === "syncing" && (
        <Empty testID="inbox-empty" title="No chats yet" text="Connect an account or an agent to see your conversations here.">
          <Button testID="inbox-connect" title="Connect an account" onPress={() => goTab("Connect")} style={s.emptyBtn} />
        </Empty>
      )}
      {rows.length > 0 && (
        <FlatList
          testID="chat-list"
          data={visible}
          keyExtractor={(r) => r.roomId}
          renderItem={({ item }) => <ChatRowItem row={item} now={now} onOpen={() => openRoom(item.roomId)} />}
          ItemSeparatorComponent={() => <View style={s.sep} />}
          ListEmptyComponent={
            <Empty title={filter === "agents" ? "No agent chats" : "No conversations here"}
              text={filter === "agents" ? "Connect an agent to start a chat." : "Check All for conversations in other categories."}>
              <Button title={filter === "agents" ? "Connect an agent" : "Show all chats"} variant="secondary"
                onPress={() => filter === "agents" ? goTab("Connect") : setFilter("all")} />
            </Empty>
          }
        />
      )}
    </View>
  );
}

function ChatRowItem({ row, now, onOpen }: { row: ChatRow; now: number; onOpen(): void }) {
  const s = useStyles();
  const status = row.isAgent ? agentActivity(row.agentStatus, row.agentStatusText) : null;
  const network = <Text testID="chat-row-network" numberOfLines={1} style={s.network}>{row.networkLabel}</Text>;
  return (
    <Pressable
      {...tid("chat-row", { roomName: row.name })}
      accessibilityRole="button"
      accessibilityLabel={row.name}
      accessibilityHint={[row.networkLabel, status, row.needsYou && "Needs you", row.unread > 0 && `${row.unread} unread`].filter(Boolean).join(", ")}
      onPress={onOpen}
      style={({ pressed }) => [s.row, pressed && s.rowPressed]}
    >
      <RoomAvatar roomId={row.roomId} name={row.name} agent={row.isAgent} attention={row.needsYou} />
      <View style={s.rowMain}>
        <View style={s.rowTop}>
          <Text testID="chat-row-name" numberOfLines={1} style={[s.name, row.unread > 0 && s.bold]}>
            {row.name}
          </Text>
          <Text numberOfLines={1} style={s.time}>{row.lastTs ? formatTime(row.lastTs, now) : ""}</Text>
        </View>
        <View style={s.rowBottom}>
          {!row.isAgent && network}
          <Text numberOfLines={1} style={[s.preview, row.unread > 0 && s.previewUnread]}>
            {rowPreview(row)}
          </Text>
          {row.unread > 0 && <Badge testID="chat-row-unread" count={badgeText(row.unread)} />}
        </View>
        {row.isAgent && <View style={s.rowBottom}>
          {network}
          {status ? (
            <Text testID="chat-row-status" style={[s.status, row.agentStatus === "offline" && s.offline]} numberOfLines={1}>
              {status}
            </Text>
          ) : null}
          {row.needsYou && <Text testID="chat-row-needs-you" numberOfLines={1} style={s.needsYou}>Needs you</Text>}
        </View>}
      </View>
    </Pressable>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.canvas },
  segmented: {
    flexDirection: "row",
    marginHorizontal: space.lg,
    marginBottom: space.sm,
    backgroundColor: c.surfaceAlt,
    borderRadius: 10,
    padding: 3,
  },
  segment: { flex: 1, minHeight: 44, alignItems: "center", justifyContent: "center", paddingVertical: 7, borderRadius: 8 },
  segmentOn: { backgroundColor: c.surface, shadowColor: "#000", shadowOpacity: 0.08, shadowRadius: 3, shadowOffset: { width: 0, height: 1 } },
  segmentText: { color: c.muted, fontSize: font.small, fontWeight: "600", fontFamily: font.family },
  segmentTextOn: { color: c.text },
  reconnecting: { color: c.warning, textAlign: "center", padding: space.md, fontFamily: font.family },
  loading: { color: c.muted, textAlign: "center", padding: space.xl, fontFamily: font.family },
  emptyBtn: { marginTop: space.md },
  sep: { height: 1, backgroundColor: c.border, marginLeft: 76 },
  row: { flexDirection: "row", alignItems: "center", gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md, backgroundColor: c.canvas },
  rowPressed: { backgroundColor: c.surfaceAlt },
  rowMain: { flex: 1, minWidth: 0, gap: 4 },
  rowTop: { flexDirection: "row", alignItems: "center", gap: space.sm },
  name: { flexShrink: 1, color: c.text, fontSize: font.body, fontWeight: "500", fontFamily: font.family },
  bold: { fontWeight: "700" },
  network: {
    flexShrink: 0,
    color: c.muted,
    maxWidth: "36%",
    fontSize: font.small - 1,
    fontFamily: font.family,
    paddingRight: space.sm,
    borderRightWidth: 1,
    borderRightColor: c.border,
  },
  time: { flexShrink: 0, marginLeft: "auto", maxWidth: "48%", color: c.muted, fontSize: font.small, fontFamily: font.family },
  rowBottom: { flexDirection: "row", alignItems: "center", gap: space.sm },
  offline: { color: c.muted },
  status: { flex: 1, minWidth: 0, color: c.agent, fontSize: font.small - 1, fontWeight: "600", fontFamily: font.family },
  preview: { flex: 1, color: c.muted, fontSize: font.small + 1, fontFamily: font.family },
  previewUnread: { color: c.text },
  needsYou: {
    flexShrink: 0,
    color: c.porchInk,
    backgroundColor: c.porchSoft,
    marginLeft: "auto",
    fontSize: font.tiny,
    fontWeight: "700",
    overflow: "hidden",
    borderRadius: 6,
    paddingHorizontal: 5,
    paddingVertical: 1,
    fontFamily: font.family,
  },
}));
