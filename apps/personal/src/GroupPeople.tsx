import { Globe2, Search } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { byServer, matchesMember, serverLabel } from "../../desktop/src/shared/group-directory";
import { useI18n } from "./use-i18n";
import "./group-people.css";

type Person = { key: string; name: string; row: ReactNode; server: string };

export function GroupPeople({ people, ownServer, examples }: {
  people: Person[]; ownServer?: string; examples?: boolean;
}) {
  const { t } = useI18n();
  const [term, setTerm] = useState("");
  const results = useRef<HTMLDivElement>(null);
  const shown = people.filter(person => matchesMember(person.server + " " + serverLabel(person.server) + " " + person.name, term));
  const label = t("timeline.directory.find");
  return <section className="group-people">
    <label><Search size={16} aria-hidden="true" />
      <input type="search" value={term} placeholder={label} aria-label={label} data-testid="group-member-search"
        onChange={event => {
          setTerm(event.target.value);
          if (results.current) results.current.scrollTop = 0;
        }} />
      <small>{term.trim() ? shown.length + " / " : ""}{people.length}</small>
    </label>
    <div className="group-member-results" data-testid="group-member-results" ref={results}>
      {examples && <p>{t("timeline.directory.fiction")}</p>}
      {byServer(shown, ownServer).map(([server, rows]) => <section className="group-server" key={server}>
        <h4 data-testid="group-server-heading"><Globe2 size={14} aria-hidden="true" />
          <bdi title={server && serverLabel(server) !== server ? server : undefined}>{serverLabel(server) || t("timeline.directory.unknown")}</bdi><small>{rows.length}</small></h4>
        {rows.map(person => <div key={person.key} data-testid={examples ? "group-example-row" : "group-member-row"}>{person.row}</div>)}
      </section>)}
      {!shown.length && <p role="status">{t("webchat.search.empty")}</p>}
    </div>
  </section>;
}
