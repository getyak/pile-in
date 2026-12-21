import { communityHost } from "./community-host";
import feedbackPortrait from "@agentstudio/brand/assets/feedback-fox-288.png";
import ownerPortrait from "@agentstudio/brand/assets/people-anime-green-288.png";
import coralPortrait from "@agentstudio/brand/assets/people-anime-coral-288.png";
import skyPortrait from "@agentstudio/brand/assets/people-anime-sky-288.png";
import amberPortrait from "@agentstudio/brand/assets/people-anime-amber-288.png";
import violetPortrait from "@agentstudio/brand/assets/people-anime-violet-288.png";
import silverPortrait from "@agentstudio/brand/assets/people-anime-silver-288.png";

// Bundled fictional characters. Identity stays local and never becomes an image request.
const portraits = [coralPortrait, skyPortrait, amberPortrait, violetPortrait, silverPortrait];
export function humanAvatarUrl(contact: { id?: string; handle?: string; name: string; color?: string }) {
  // Only the dedicated Matrix account, never a matching nickname.
  if (contact.id === communityHost.mxid) return feedbackPortrait;
  const identity = contact.id || contact.handle || contact.name || "friend";
  if (identity === "self") return ownerPortrait;
  let seed = 2166136261;
  for (const char of identity) seed = Math.imul(seed ^ char.codePointAt(0)!, 16777619) >>> 0;
  return portraits[seed % portraits.length]!;
}
export const groupArtwork = [coralPortrait, skyPortrait, amberPortrait, violetPortrait];
