import type { MessageIdOf } from "../types.js";
import approvals from "./approvals.js";
import artifactworkspace from "./artifactworkspace.js";
import assistants from "./assistants.js";
import card from "./card.js";
import chatlist from "./chatlist.js";
import common from "./common.js";
import composer from "./composer.js";
import connections from "./connections.js";
import contacts from "./contacts.js";
import creation from "./creation.js";
import discovery from "./discovery.js";
import friends from "./friends.js";
import matrixagentcard from "./matrixagentcard.js";
import matrixchat from "./matrixchat.js";
import matrixconversations from "./matrixconversations.js";
import mcp from "./mcp.js";
import message from "./message.js";
import nav from "./nav.js";
import nodes from "./nodes.js";
import preferences from "./preferences.js";
import profile from "./profile.js";
import quicktools from "./quicktools.js";
import runs from "./runs.js";
import runner from "./runner.js";
import settings from "./settings.js";
import sharing from "./sharing.js";
import social from "./social.js";
import task from "./task.js";
import time from "./time.js";
import timeline from "./timeline.js";
import webchat from "./webchat.js";
import webworkspace from "./webworkspace.js";

/** Every namespace, in every shipped language. Clients pass this to createTranslator. */
export const namespaces = { approvals, artifactworkspace, assistants, card, chatlist, common, composer, connections, contacts, creation, discovery, friends, matrixagentcard, matrixchat, matrixconversations, mcp, message, nav, nodes, preferences, profile, quicktools, runner, runs, settings, sharing, social, task, time, timeline, webchat, webworkspace };

export type MessageId = MessageIdOf<typeof namespaces>;
