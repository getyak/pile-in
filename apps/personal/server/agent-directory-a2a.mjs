import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { inspectAgentCard, integrationURL } from './integrations.mjs';
import { t } from './i18n.mjs';

const maxEntries = 20;
const maxFileBytes = 64 * 1024;
const concurrency = 3;
const daily = 24 * 60 * 60 * 1000;
const manualRefreshGap = 30_000;
const configUnavailable = () => t('serverconnect.directory.configUnavailable');
const cardsUnavailable = () => t('serverconnect.directory.cardsUnavailable');

function httpsURL(value) {
  if (typeof value !== 'string' || value.length > 2048 || !/^https:\/\//i.test(value)
    || /[\u0000-\u0020\u007f?#\\]/.test(value)) throw new Error(configUnavailable());
  return integrationURL(value);
}

function label(value, limit) {
  if (value === undefined) return '';
  if (typeof value !== 'string') throw new Error(configUnavailable());
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, limit);
}

async function readCatalog(path) {
  if (!path) return new Map();
  if (typeof path !== 'string' || !isAbsolute(path)) throw new Error(configUnavailable());
  let file;
  try {
    file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > maxFileBytes) throw new Error(configUnavailable());
    const buffer = Buffer.alloc(maxFileBytes + 1);
    let size = 0;
    while (size < buffer.length) {
      const { bytesRead } = await file.read(buffer, size, buffer.length - size, size);
      if (!bytesRead) break;
      size += bytesRead;
    }
    if (size > maxFileBytes) throw new Error(configUnavailable());
    const entries = JSON.parse(buffer.toString('utf8', 0, size));
    if (!Array.isArray(entries) || entries.length > maxEntries) throw new Error(configUnavailable());
    const catalog = new Map();
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)
        || Object.keys(entry).some(key => !['id', 'url', 'name', 'description', 'featured', 'site'].includes(key))
        || typeof entry.id !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(entry.id) || catalog.has(entry.id)
        || (entry.featured !== undefined && typeof entry.featured !== 'boolean')) throw new Error(configUnavailable());
      const url = httpsURL(entry.url);
      const pathName = new URL(url).pathname;
      if (pathName !== '/' && !pathName.endsWith('.json')) throw new Error(configUnavailable());
      catalog.set(entry.id, {
        id: entry.id, url, name: label(entry.name, 100), description: label(entry.description, 800),
        featured: entry.featured === true, site: entry.site === undefined ? undefined : httpsURL(entry.site),
      });
    }
    return catalog;
  } catch (error) {
    if (!file && error?.code === 'ENOENT') return new Map();
    throw error;
  } finally {
    await file?.close();
  }
}

function publicEntry(entry, result, now) {
  const profile = result?.profile;
  const unavailable = !profile || result.unavailable || now - Date.parse(profile.checkedAt) >= daily;
  return {
    id: 'a2a_' + entry.id, kind: 'a2a', url: entry.url,
    name: entry.name || profile?.name || new URL(entry.url).hostname,
    description: entry.description || profile?.description || '',
    ...(entry.site && { site: entry.site }),
    ...(entry.featured && { featured: true }),
    ...(profile && { skills: profile.skills, checkedAt: profile.checkedAt }),
    ...((result?.requiresAuth || profile?.requiresAuth) && { requiresAuth: true }),
    ...((result?.paymentDeclared || profile?.paymentDeclared) && { paymentDeclared: true }),
    ...(unavailable && { unavailable: true }),
  };
}

export class A2ADirectory {
  #file;
  #fetch;
  #notify;
  #now;
  #timer;
  #closed = false;
  #catalog = new Map();
  #records = new Map();
  #configError;
  #loading;
  #controller;
  #attemptedAt = -Infinity;
  #checkedAt = null;

  constructor({ file, fetch = globalThis.fetch, notify, now = Date.now } = {}) {
    this.#file = file;
    this.#fetch = fetch;
    this.#notify = notify;
    this.#now = now;
    if (file) {
      this.#timer = setInterval(async () => {
        const changed = await this.#update(true);
        if (!this.#closed && changed) this.#notify?.();
      }, daily).unref();
    }
  }

  async snapshot({ refresh = false } = {}) {
    await this.#update(refresh);
    const now = this.#now();
    const entries = [...this.#catalog.values()].map(entry => publicEntry(entry, this.#records.get(entry.id), now));
    const hasProfile = entries.some(entry => entry.checkedAt);
    const status = !hasProfile ? 'unavailable' : entries.some(entry => entry.unavailable) ? 'cached' : 'fresh';
    const error = this.#configError || (this.#checkedAt && !hasProfile && cardsUnavailable());
    return { entries, source: { status, checkedAt: this.#checkedAt,
      ...(!this.#closed && this.#controller && entries.length && { refreshing: true }), ...(error && { error }) } };
  }

  close() {
    this.#closed = true;
    clearInterval(this.#timer);
    this.#controller?.abort();
  }

  async #update(refresh) {
    if (this.#closed || !this.#file) return false;
    this.#loading ??= this.#load().finally(() => { this.#loading = null; });
    const changed = await this.#loading;
    this.#refreshIfDue(refresh);
    return changed;
  }

  async #load() {
    let catalog;
    let error;
    try {
      catalog = await readCatalog(this.#file);
    } catch {
      catalog = new Map();
      error = configUnavailable();
    }
    if (this.#closed) return false;
    const changed = catalog.size !== this.#catalog.size
      || [...catalog].some(([id, entry]) => this.#catalog.get(id)?.url !== entry.url);
    if (changed) {
      this.#controller?.abort();
      this.#checkedAt = null;
      this.#attemptedAt = -Infinity;
      for (const [id, entry] of this.#catalog) {
        if (catalog.get(id)?.url !== entry.url) this.#records.delete(id);
      }
    }
    const configErrorChanged = error !== this.#configError;
    this.#configError = error;
    this.#catalog = catalog;
    return changed || configErrorChanged;
  }

  #refreshIfDue(manual = false) {
    if (this.#closed || !this.#catalog.size || this.#controller) return;
    const now = this.#now();
    if (now - this.#attemptedAt < (manual ? manualRefreshGap : daily)) return;
    const controller = new AbortController();
    this.#controller = controller;
    this.#attemptedAt = now;
    void this.#refresh([...this.#catalog.values()], controller);
  }

  async #refresh(entries, controller) {
    const { signal } = controller;
    const results = new Map();
    const queue = entries.values();
    const worker = async () => {
      for (const entry of queue) {
        if (signal.aborted) return;
        results.set(entry.id, await this.#readCard(entry, signal));
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, entries.length) }, worker));
    this.#controller = null;
    if (this.#closed) return;
    if (signal.aborted) {
      this.#refreshIfDue();
      return;
    }
    this.#records = results;
    this.#checkedAt = new Date(this.#now()).toISOString();
    this.#notify?.();
  }

  async #readCard(entry, signal) {
    let code;
    try {
      const discovery = await inspectAgentCard(entry.url, {
        signal, preview: true,
        fetch: (url, init) => {
          init.signal.throwIfAborted();
          return this.#fetch(url, { ...init, method: 'GET', credentials: 'omit' });
        },
      });
      if (discovery) {
        const { name, description, skills } = discovery.a2aCard;
        return { profile: { name, description, skills, checkedAt: new Date(this.#now()).toISOString(),
          requiresAuth: discovery.requiresAuth, paymentDeclared: discovery.paymentDeclared } };
      }
    } catch (error) {
      code = error?.code;
    }
    return {
      unavailable: true,
      // A network failure can retain the public profile, but an explicit response that
      // rejects the card's compatibility, authentication, or payment cannot.
      profile: code ? undefined : this.#records.get(entry.id)?.profile,
      requiresAuth: code === 'integration_auth_required',
      paymentDeclared: code === 'integration_payment_required',
    };
  }
}
