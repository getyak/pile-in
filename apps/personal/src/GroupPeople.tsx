import { Search } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useI18n } from "./use-i18n";
import "./group-people.css";

export function GroupPeople({ people }: { people: { key: string; name: string; row: ReactNode }[] }) {
  const { t } = useI18n();
  const [term, setTerm] = useState("");
  const needle = term.trim().toLowerCase();
  const shown = people.filter(person => !needle || person.name.toLowerCase().includes(needle));
  const label = t("timeline.search.memberSearch");
  return <section className="group-people">
    <label><Search size={16} aria-hidden="true" />
      <input type="search" value={term} placeholder={label} aria-label={label} data-testid="group-member-search"
        onChange={event => setTerm(event.target.value)} />
      <small>{needle ? shown.length + " / " : ""}{people.length}</small>
    </label>
    {shown.map(person => <div key={person.key} data-testid="group-member-row">{person.row}</div>)}
    {!shown.length && <p role="status">{t("webchat.search.empty")}</p>}
  </section>;
}
