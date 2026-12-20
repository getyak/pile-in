import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_ASK_REQUEST,
  type AskSelection,
  buildAskQuote,
  classifyRoom,
  roomDisplayName,
  roomMessages,
  selectAskAgent,
  selectedAskAgent,
  submitReviewedAsk,
  syncAskSelection,
} from "@agentstudio/core";
import { errorText } from "../lib/errors";
import { useStore } from "../lib/hooks";
import { askableAgents } from "../lib/logic";
import { useWorkspace } from "../lib/workspace";
import { agentMark, useLocalConnectors } from "../lib/marks";
import { RoomAvatar } from "./Avatar";

type AskModalProps = {
  roomId: string;
  messageId: string;
  onClose(): void;
  onSent(agentRoomId: string): void;
};

/** A different source must never inherit a previously reviewed quote or consent. */
export function AskModal(props: AskModalProps) {
  return <AskReview key={JSON.stringify([props.roomId, props.messageId])} {...props} />;
}

function AskReview({ roomId, messageId, onClose, onSent }: AskModalProps) {
  const { rt, go } = useWorkspace();
  const agentsSnap = useStore(rt.agents);
  const local = useLocalConnectors();
  const agents = askableAgents(agentsSnap.items);
  const [selection, setSelection] = useState<AskSelection>(() => syncAskSelection(null, agents));
  const recipient = syncAskSelection(selection, agents);
  if (selection !== recipient) setSelection(recipient);
  const agent = selectedAskAgent(recipient, agents);
  const [request, setRequest] = useState(DEFAULT_ASK_REQUEST);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sending = useRef(false);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // Snapshot the context once, when the sheet opens.
  const ctx = useMemo(() => {
    const room = rt.matrix.getRoom(roomId);
    if (!room) return null;
    const me = rt.matrix.userId;
    const messages = roomMessages(room, me);
    const idx = messages.findIndex((m) => m.id === messageId);
    if (idx < 0) return null;
    const cls = classifyRoom(room, me);
    return {
      anchorEventId: messages[idx]!.id,
      lines: buildAskQuote(messages, idx),
      chatName: roomDisplayName(room, me),
      network: cls.network,
      app: cls.networkLabel,
    };
  }, [rt, roomId, messageId]);
  const [included, setIncluded] = useState<boolean[]>(() => ctx?.lines.map(() => true) ?? []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !sending.current) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const skipPreview = !!agent?.consent.ask_without_preview && included.every(Boolean);
  const canSend = !!agent && !!ctx && included.some(Boolean) && !busy;

  async function send() {
    if (!canSend || !ctx || !recipient || recipient === "unavailable" || sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      const destination = await submitReviewedAsk(
        { tasks: rt.tasks, matrix: rt.matrix, agents: rt.agents },
        {
          recipient,
          request,
          origin: {
            room_id: roomId,
            network: ctx.network,
            chat_name: ctx.chatName,
            anchor_event_id: ctx.anchorEventId,
          },
          app: ctx.app,
          lines: ctx.lines,
          included,
          skipPreview,
        },
        () => mounted.current,
      );
      if (!mounted.current) return;
      if (destination) onSent(destination);
      else onClose();
    } catch (e) {
      if (!mounted.current) return;
      sending.current = false;
      setError(errorText(e));
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && !sending.current && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="ask-title">
        <h2 id="ask-title">Ask an agent</h2>
        {agents.length === 0 ? (
          <div className="empty small-empty">
            <p className="muted" role="status">
              {agentsSnap.loading ? "Loading agents…" : agentsSnap.error != null
                ? "Couldn’t refresh agents. Retrying…"
                : "No agents connected yet. Connect one to ask for help."}
            </p>
            {!agentsSnap.loading && agentsSnap.error == null && (
              <button type="button"
                className="btn primary"
                disabled={busy}
                onClick={() => {
                  onClose();
                  go("connect");
                }}
              >
                Connect an agent
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="agent-picker" role="radiogroup" aria-label="Agent">
              {agents.map((a) => (
                <button type="button"
                  key={a.id}
                  role="radio"
                  aria-checked={a === agent}
                  disabled={busy}
                  data-testid={`ask-agent-${a.name}`}
                  className={`agent-choice${a === agent ? " selected" : ""}`}
                  onClick={() => {
                    if (a === agent || sending.current) return;
                    setSelection(selectAskAgent(a));
                    setError(null);
                  }}
                >
                  <RoomAvatar roomId={a.room_id} name={a.name} agent mark={agentMark(a, local)} size={28} />
                  <span>{a.name}</span>
                </button>
              ))}
            </div>
            {recipient === "unavailable" && !busy && (
              <p className="error small" role="alert">The selected agent is no longer available. Choose an agent to continue.</p>
            )}
            <label className="field">
              <span>What should it do?</span>
              <input data-testid="ask-request" disabled={busy} value={request} onChange={(e) => setRequest(e.target.value)} />
            </label>
            {!ctx ? (
              <p className="error small">This message is no longer available.</p>
            ) : skipPreview ? (
              <p className="muted small">
                {ctx.lines.length} {ctx.lines.length === 1 ? "message" : "messages"} from {ctx.chatName} will be
                shared.
              </p>
            ) : (
              <>
                <div className="field-label">
                  Shared from {ctx.chatName} in {ctx.app}
                </div>
                <ul className="ask-lines">
                  {ctx.lines.map((l, i) => (
                    <li key={i} data-testid="ask-line" className={included[i] ? "" : "excluded"}>
                      <label>
                        <input
                          type="checkbox"
                          data-testid="ask-line-toggle"
                          disabled={busy}
                          checked={!!included[i]}
                          onChange={(e) => setIncluded((v) => v.map((x, j) => (j === i ? e.target.checked : x)))}
                        />
                        <span className="ask-speaker">{l.speaker}:</span> <span className="ask-text">{l.text}</span>
                      </label>
                    </li>
                  ))}
                </ul>
                {recipient && recipient !== "unavailable" && !agent?.consent.ask_without_preview && (
                  <label className="check">
                    <input
                      type="checkbox"
                      data-testid="ask-dont-ask"
                      disabled={busy}
                      checked={recipient.dontAsk}
                      onChange={(e) => setSelection({ ...recipient, dontAsk: e.target.checked })}
                    />
                    Don't ask again for this agent
                  </label>
                )}
              </>
            )}
          </>
        )}
        {error && (
          <p className="error small" role="alert">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button type="button" data-testid="ask-cancel" className="btn secondary" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button type="button"
            data-testid="ask-send"
            className="btn primary"
            disabled={!canSend}
            onClick={() => void send()}
          >
            {busy ? "Sending…" : "Send"}
          </button>
        </div>
      </div>
    </div>
  );
}
