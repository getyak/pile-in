import type { MessageIdOf } from "../../types.js";
import serveractions from "./serveractions.js";
import serverchat from "./serverchat.js";
import serverconnect from "./serverconnect.js";
import servercore from "./servercore.js";
import servererrors from "./servererrors.js";
import serverfriends from "./serverfriends.js";
import serverrun from "./serverrun.js";

/**
 * Every namespace only the personal server sends. Clients never load these, so a
 * server message never reaches a browser bundle or the iOS strings file.
 */
export const serverNamespaces = { serveractions, serverchat, serverconnect, servercore, servererrors, serverfriends, serverrun };

export type ServerMessageId = MessageIdOf<typeof serverNamespaces>;
