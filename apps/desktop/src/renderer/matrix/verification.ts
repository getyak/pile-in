import { t } from "../../shared/locale";
import { Method, type MatrixClient } from "matrix-js-sdk";
import { CryptoEvent, type CryptoApi } from "matrix-js-sdk/lib/crypto-api/index";
import {
  VerificationPhase, VerificationRequestEvent, VerifierEvent, type VerificationRequest, type Verifier,
} from "matrix-js-sdk/lib/crypto-api/verification";
import type { MatrixVerificationView } from "../../../../personal/src/matrix-contract";

export class MatrixVerificationError extends Error {}

type Comparison = {
  flowId: string; request: VerificationRequest; starting?: boolean; verifier?: Verifier; replied?: boolean;
  displayed?: { id: string; value: string };
};
type MasterKeys = { master_keys?: Record<string, { keys?: Record<string, string> }>; failures?: Record<string, unknown> };

export class MatrixVerification {
  private readonly requests = new Map<string, Comparison>();
  private readonly trust = new Map<string, boolean>();
  private readonly checks = new Map<string, symbol>();
  private bootstrapInFlight?: Promise<void>;

  constructor(
    private readonly client: MatrixClient,
    private readonly peerForRoom: (roomId: string) => string | undefined,
    private readonly onChanged: () => void,
  ) {
    client.on(CryptoEvent.VerificationRequestReceived, request => {
      const roomId = request.roomId;
      if (roomId && this.peerForRoom(roomId) === request.otherUserId && !request.isSelfVerification) this.track(roomId, request);
    });
    client.on(CryptoEvent.UserTrustStatusChanged, mxid => {
      if (mxid === client.getUserId()) this.invalidateTrust();
      else {
        this.trust.delete(mxid);
        this.checks.delete(mxid);
        this.onChanged();
        this.checkTrust(mxid);
      }
    });
    client.on(CryptoEvent.KeysChanged, () => this.invalidateTrust());
  }

  private invalidateTrust() {
    this.trust.clear();
    this.checks.clear();
    this.onChanged();
  }

  private get crypto(): CryptoApi {
    const crypto = this.client.getCrypto();
    if (!crypto) throw new MatrixVerificationError(t("matrixclient.verify.encryptionNotReady"));
    return crypto;
  }

  private peer(roomId: string): string {
    const peer = this.peerForRoom(roomId);
    if (!peer) throw new MatrixVerificationError(t("matrixclient.error.confirmFriendFirst"));
    return peer;
  }

  private checkTrust(peer: string) {
    if (this.trust.has(peer) || this.checks.has(peer)) return;
    const crypto = this.client.getCrypto();
    if (!crypto) return;
    const check = Symbol();
    this.checks.set(peer, check);
    void crypto.getUserVerificationStatus(peer).then(status => {
      if (this.checks.get(peer) !== check) return;
      this.trust.set(peer, status.isCrossSigningVerified());
      this.onChanged();
    }).catch(() => {}).finally(() => { if (this.checks.get(peer) === check) this.checks.delete(peer); });
  }

  private comparison(entry: Comparison) {
    const callbacks = entry.verifier?.getShowSasCallbacks();
    if (!callbacks || entry.replied) return;
    const value = JSON.stringify([callbacks.sas.emoji, callbacks.sas.decimal]);
    if (entry.displayed?.value !== value) entry.displayed = { id: crypto.randomUUID(), value };
    return { callbacks, id: entry.displayed.id };
  }

  view(roomId: string, peer: string): MatrixVerificationView | undefined {
    const entry = this.requests.get(roomId);
    if (entry?.request.otherUserId === peer) {
      const { request, verifier, replied } = entry;
      if (request.phase === VerificationPhase.Cancelled) return { phase: "cancelled" };
      if (request.phase === VerificationPhase.Requested && !request.initiatedByMe) return { phase: "offer", flowId: entry.flowId };
      const comparison = !replied && verifier && this.comparison(entry);
      if (comparison) return { phase: "compare", flowId: entry.flowId, comparisonId: comparison.id, ...comparison.callbacks.sas };
      if (request.phase !== VerificationPhase.Done) return { phase: "waiting", flowId: entry.flowId };
    }
    this.checkTrust(peer);
    return this.trust.get(peer) ? { phase: "verified" } : undefined;
  }

  private track(roomId: string, request: VerificationRequest) {
    const previous = this.requests.get(roomId)?.request;
    if (previous === request || previous?.pending) return;
    const entry: Comparison = { request, flowId: crypto.randomUUID() };
    this.requests.set(roomId, entry);
    const update = () => {
      if (this.requests.get(roomId) !== entry || this.peerForRoom(roomId) !== request.otherUserId) return;
      if (request.phase === VerificationPhase.Done) {
        this.trust.delete(request.otherUserId);
        this.checks.delete(request.otherUserId);
        this.checkTrust(request.otherUserId);
      }
      if (request.phase === VerificationPhase.Ready && request.initiatedByMe && !entry.starting) {
        entry.starting = true;
        void request.startVerification("m.sas.v1").then(verifier => this.attach(entry, verifier)).catch(() => {
          if (request.pending) void request.cancel().catch(() => {});
        });
      }
      if (request.phase === VerificationPhase.Started && request.verifier) this.attach(entry, request.verifier);
      this.onChanged();
    };
    request.on(VerificationRequestEvent.Change, update);
    update();
  }

  private attach(entry: Comparison, verifier: Verifier) {
    if (entry.verifier === verifier) return;
    entry.verifier = verifier;
    verifier.on(VerifierEvent.ShowSas, this.onChanged);
    void verifier.verify().catch(() => {}).finally(this.onChanged);
  }

  setup(roomId: string) {
    this.peer(roomId);
    return this.bootstrap();
  }

  bootstrap(): Promise<void> {
    this.bootstrapInFlight ??= this.initializeIdentity().finally(() => { this.bootstrapInFlight = undefined; });
    return this.bootstrapInFlight;
  }

  private async initializeIdentity() {
    if (await this.crypto.isCrossSigningReady()) return;
    const user = this.client.getSafeUserId();
    const keys = () => this.client.http.authedRequest<MasterKeys>(
      Method.Post, "/keys/query", undefined, { device_keys: { [user]: [] } },
    );
    const response = await keys();
    if (response.master_keys?.[user] || Object.keys(response.failures || {}).length) {
      throw new MatrixVerificationError(t("matrixclient.verify.restoreIdentityFirst"));
    }
    // A conforming homeserver accepts a first publication without UIA.
    // Supplying UIA would also authorize replacing a concurrently published identity.
    await this.crypto.bootstrapCrossSigning({ authUploadDeviceSigningKeys: submit => submit(null) });
    this.invalidateTrust();
    const [master, readBack] = await Promise.all([this.crypto.getCrossSigningKeyId(), keys()]);
    if (!master || readBack.master_keys?.[user]?.keys?.[`ed25519:${master}`] !== master) {
      throw new MatrixVerificationError(t("matrixclient.verify.identityUnconfirmed"));
    }
  }

  async start(roomId: string) {
    const peer = this.peer(roomId);
    await this.bootstrap();
    if (this.requests.get(roomId)?.request.pending) return;
    if (!await this.crypto.getUserCrossSigningKeys(peer)) throw new MatrixVerificationError(t("matrixclient.verify.peerIdentityPending"));
    this.track(roomId, await this.crypto.requestVerificationDM(peer, roomId));
  }

  async accept(roomId: string, flowId: string) {
    const { request } = this.request(roomId, flowId);
    if (request.initiatedByMe || request.phase !== VerificationPhase.Requested) throw new MatrixVerificationError(t("matrixclient.verify.requestUpdated"));
    await this.bootstrap();
    await request.accept();
  }

  async cancel(roomId: string, flowId: string) {
    await this.request(roomId, flowId).request.cancel();
  }

  async reply(roomId: string, flowId: string, comparisonId: string, matches: boolean) {
    const entry = this.request(roomId, flowId);
    const comparison = this.comparison(entry);
    if (!comparison || comparison.id !== comparisonId) throw new MatrixVerificationError(t("matrixclient.verify.codeChanged"));
    if (matches) await comparison.callbacks.confirm();
    else comparison.callbacks.mismatch();
    entry.replied = true;
    this.onChanged();
  }

  private request(roomId: string, flowId: string) {
    const peer = this.peer(roomId);
    const entry = this.requests.get(roomId);
    if (!entry?.request.pending || entry.request.otherUserId !== peer || entry.flowId !== flowId) {
      throw new MatrixVerificationError(t("matrixclient.verify.requestStale"));
    }
    return entry;
  }
}
