import { isLoopbackHost } from "./loopback.mjs";

/** An http(s) address that is safe to hand to the browser. */
export const webLink = (value?: string | null, { allowLoopback = false } = {}) => {
  try {
    const url = new URL(value || "");
    const loopback = allowLoopback && url.protocol === "http:" && isLoopbackHost(url.hostname);
    return (url.protocol === "https:" || loopback) && !url.username && !url.password ? url.href : null;
  } catch { return null; }
};
