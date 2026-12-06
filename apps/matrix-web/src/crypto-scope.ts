type ScopeStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const activeScopeKey = 'agentroom-matrix-web-crypto-scope-v1';
export const cryptoCleanupMs = 1_500;

export function isCurrentCryptoScope(storage: ScopeStorage, prefix: string, key = activeScopeKey) {
  return storage.getItem(key) === prefix;
}

export function rememberCryptoScope(storage: ScopeStorage, prefix: string, key = activeScopeKey) {
  storage.setItem(key, prefix);
}

export async function retireCryptoScope(storage: ScopeStorage, prefix: string, closed: Promise<unknown>, clear: (prefix: string) => Promise<void>, key = activeScopeKey) {
  // Called under the app Web Lock. A copied session must fail its scope check before a pending delete can outlive the lock.
  if (isCurrentCryptoScope(storage, prefix, key)) storage.removeItem(key);
  const cleanup = closed.then(() => clear(prefix)).catch(() => {});
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([cleanup, new Promise<void>(resolve => { timer = setTimeout(resolve, cryptoCleanupMs); })]);
  } finally {
    clearTimeout(timer);
  }
}
