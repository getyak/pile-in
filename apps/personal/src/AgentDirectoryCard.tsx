import { useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "./api";
import { Avatar } from "./ContactAvatar";
import type { LocalAgentId } from "./types";

export function CatalogAvatar({ id, name, hasIcon }: { id: string; name: string; hasIcon?: boolean }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [image, setImage] = useState<string | undefined>();
  useEffect(() => {
    if (!hasIcon || !anchor.current) return;
    let current = true;
    const load = () => {
      void api<{ icon: string | null }>(`/assistants/icons/${encodeURIComponent(id)}`)
        .then(result => { if (current && result.icon) setImage(result.icon); }).catch(() => {});
    };
    const observer = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { observer?.disconnect(); load(); }
    }, { rootMargin: "96px" });
    if (observer) observer.observe(anchor.current); else load();
    return () => { current = false; observer?.disconnect(); };
  }, [id, hasIcon]);
  return <span ref={anchor} className="im-directory-avatar">
    <Avatar contact={{ kind: "agent", name, color: "teal", avatarAgent: id as LocalAgentId, avatarDataUrl: hasIcon ? image : undefined }} size="small" />
  </span>;
}

export function AgentDirectoryCard({ id, icon, name, meta, description, details, action, children }: {
  id: string; icon: ReactNode; name: string; meta: ReactNode; description?: string;
  details?: ReactNode; action?: ReactNode; children?: ReactNode;
}) {
  return <article className="im-assistant-catalog-card" data-testid={`im-assistant-entry-${id}`}>
    <div className="im-assistant-catalog-heading">
      {icon}
      <div><h3>{name}</h3><span>{meta}</span></div>
      {action}
    </div>
    {description && <p className="im-assistant-description">{description}</p>}
    {children}
    {details}
  </article>;
}
