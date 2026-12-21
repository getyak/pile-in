import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { t } from "@agentstudio/i18n";
import { ChatSendButton } from "./ChatMessage";
import { ChatComposer } from "./ChatComposer";
import { submitComposerOnEnter } from "./ComposerEmojiButton";

type Entry = "guide" | "community";

// Only store acknowledgements. These are product introductions, not Matrix read receipts.
export function useWelcomeRead(actor: string) {
  const prefix = "pile-in:welcome:" + actor + ":";
  const [seen, setSeen] = useState(() => {
    try {
      return { guide: !!localStorage.getItem(prefix + "guide"), community: !!localStorage.getItem(prefix + "community") };
    } catch { return { guide: false, community: false }; }
  });
  const mark = useCallback((entry: Entry) => {
    setSeen(current => current[entry] ? current : { ...current, [entry]: true });
    try { localStorage.setItem(prefix + entry, "1"); } catch { /* Private browsing may only allow in-memory state. */ }
  }, [prefix]);
  useEffect(() => {
    const receive = (event: StorageEvent) => {
      if (!event.newValue) return;
      for (const entry of ["guide", "community"] as const) {
        if (event.key === prefix + entry) setSeen(current => ({ ...current, [entry]: true }));
      }
    };
    window.addEventListener("storage", receive);
    return () => window.removeEventListener("storage", receive);
  }, [prefix]);
  return { ...seen, mark };
}

// A self-hosted service without support must never forward a question to another deployment.
export function LocalGuide({ intro }: { intro: ReactNode }) {
  const [draft, setDraft] = useState("");
  const [questions, setQuestions] = useState<string[]>([]);
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (questions.length && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [questions]);
  const answer = (text: string) => {
    if (/mac|windows|linux|wsl|computer|connect|电脑|電腦|设备|裝置|连接|連接|パソコン|接続/i.test(text)) return t("webworkspace.welcome.connectHint");
    if (/group|community|群|来都来了|來都來了|グループ/i.test(text)) return t("webworkspace.welcome.officialGroup") + " · " + t("timeline.officialGroupName");
    if (/agent|bot|助手|助理|内置|內建|内蔵/i.test(text)) return t("webworkspace.welcome.agentHint");
    return t("webworkspace.welcome.localMiss");
  };
  const label = t("webworkspace.welcome.local");
  return <>
    <div className="web-welcome-scroll" ref={scroll}>
      {intro}
      <div className="web-guide-answers" role="log">
        {questions.map((text, index) => <div key={index}>
          <p dir="auto">{text}</p><p>{answer(text)}</p>
        </div>)}
      </div>
    </div>
    <form className="web-composer" onSubmit={event => {
      event.preventDefault();
      if (!draft.trim()) return;
      setQuestions(current => [...current, draft.trim()]);
      setDraft("");
    }}>
      <ChatComposer send={<ChatSendButton testId="web-agent-send" disabled={!draft.trim()} />}>
        <textarea rows={1} aria-label={label} placeholder={label} maxLength={4000} data-testid="web-agent-input"
          value={draft} onChange={event => setDraft(event.target.value)} onKeyDown={submitComposerOnEnter} />
      </ChatComposer>
    </form>
  </>;
}
