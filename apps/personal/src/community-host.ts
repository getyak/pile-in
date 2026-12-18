import { t as translate } from "@agentstudio/i18n";

// The public Matrix member behind the official feedback contact.
export const communityHost = {
  get name() { return translate("timeline.officialFeedbackName"); },
  mxid: "@ar_48b3daf2e36a1f85c0b6246d37f7aec14c0ad5893cb992858c9d63a7943ba47b:agentroom-matrix.roamorrow.com",
} as const;
