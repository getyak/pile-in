// The desktop has no language channel yet (docs/personal/i18n-design.md §13.2): the main process
// cannot read the renderer's `localStorage["pile-in.locale"]`, and the retained Matrix workspace
// has no language owner of its own. `@agentstudio/i18n` renders English while no process owns the
// language, so the shared personal modules this app imports by path would answer in English.
// Until the channel exists, every desktop entry that reaches those modules pins the language the
// app shipped in; the personal workspace keeps its own owner and its language preference.
import { setActiveLocale } from "../../../../packages/i18n/dist/index.js";

setActiveLocale("zh-Hans");
