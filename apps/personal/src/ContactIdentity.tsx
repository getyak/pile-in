import { Avatar, friendPersonPortrait, syncedAgentPortrait } from "./ContactAvatar";
import "./contact-identity.css";

export function ContactIdentity({ code, name, agent }: { code: string; name?: string; agent?: string }) {
  const title = agent || name || code;
  return <div className="contact-identity">
    <Avatar contact={agent ? syncedAgentPortrait(agent) : friendPersonPortrait(code, title)} />
    <div>
      <strong dir="auto">{title}</strong>
      {title !== code && <small dir="ltr">{agent && name && <><bdi>{name}</bdi> · </>}{code}</small>}
    </div>
  </div>;
}
