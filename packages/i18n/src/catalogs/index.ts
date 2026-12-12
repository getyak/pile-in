import type { MessageIdOf } from "../types.js";
import approvals from "./approvals.js";
import chatlist from "./chatlist.js";
import common from "./common.js";
import creation from "./creation.js";
import nav from "./nav.js";
import preferences from "./preferences.js";
import runs from "./runs.js";
import settings from "./settings.js";
import time from "./time.js";
import timeline from "./timeline.js";

/** Every namespace, in every shipped language. Clients pass this to createTranslator. */
export const namespaces = { approvals, chatlist, common, creation, nav, preferences, runs, settings, time, timeline };

export type MessageId = MessageIdOf<typeof namespaces>;
