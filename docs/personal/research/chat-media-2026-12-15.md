# Chat media across devices · 15 December 2026

The acceptance case is a person sending a photo from a phone, followed by a JavaScript document. Someone at a Mac should recognize both before clicking anything. A photo of a receipt or a tall screenshot must retain its edges. The sender should be able to write the next message while the first upload is still on the network.

## What informed the design

| Reference | Evidence | Decision for this conversation |
| --- | --- | --- |
| [Telegram Desktop photo renderer](https://github.com/telegramdesktop/tdesktop/blob/dev/Telegram/SourceFiles/history/view/media/history_view_photo.cpp) | The open-source renderer distinguishes single photos, grouped layouts and actions on the source. | Make the whole picture the tap target. Use a two-column layout on desktop and Web for multiple pictures while keeping each original aspect ratio. Tight photographic crops would hide text in screenshots. |
| [Signal Desktop attachment helpers](https://github.com/signalapp/Signal-Desktop/blob/main/ts/util/Attachment.std.ts) | Type support, dimensions, thumbnails, pending transfers and invalid files have separate handling. | Use typed media, bound the decoded iPhone preview and fall back to a named file when decoding fails. Size and extension are useful even without a visual preview. |
| [Instagram DM replies](https://about.fb.com/news/2024/03/instagram-dm-updates/) and [in-thread music previews](https://about.fb.com/news/2025/02/new-instagram-dm-features-stay-connected/) | Meta demonstrates rich replies with several media types and playback inside the thread. | Let readers recognize, play or quote a message in context. External embeds and automatic playback would incur unwanted requests or sound. |
| [WeChat iOS Live Photo behavior reported by IT Home](https://m.ithome.com/html/867655.htm) | A still image is available before the user asks for motion. Original quality and transfer size are separate choices. This is a secondary account of one feature. | Prefer a still or poster while scrolling. Use deliberate playback and retain the original transfer for file attachments. This comparison makes no claim about WeChat internals or support for Live Photos here. |
| [Element room files](https://docs.element.io/latest/element-support/matrix-rooms/managing-a-room-room-info/) | Files can be browsed and downloaded with identifying metadata. | Give the filename the first line, reserve a second line for type and size, and keep the original accessible. Show small UTF-8 sources as escaped text, never as a running document. |

## Common hierarchy, native controls

The same content gets the same visual weight for incoming and outgoing messages. Alignment, avatar, author, Agent attribution and transfer status carry identity. These signals remain outside the photo. The caption follows the media. Only suppress legacy placeholder text when structured content proves it redundant. Preserve literal captions, including bracketed text.

| Content | Mac and Web | Native iPhone |
| --- | --- | --- |
| Text, short emoji, link | Selectable text, larger standalone emoji, local destination card for a recognized map link | Native text, standalone emoji and corresponding map destinations |
| Photo | Fit inside the timeline, open the original, navigate siblings | Fit an ImageIO thumbnail, tap for the original or system preview |
| Video, audio | Native browser controls for supported small files, deliberate opening for larger files | Poster for small videos, tap to load audio, system viewer for the original |
| Document | Type-specific icon, wrapping filename, format and size, original download and small plain-text preview | System symbols and the same information order, original in Quick Look |
| Sending | Local pending row, transfer progress, retry in place and match the receipt | Local pending row owned by the signed-in store, progress, retry or discard |

Device chats, eligible direct chats and groups use the Friends media protocol. A local desktop Agent conversation can render its staged files. A group Agent can return documents under the existing tool contract. Rendering a message never grants an Agent access to another chat. A text-only connection stays text-only. A location is a link provided by the user. There is no GPS lookup, external map tile fetch or new recording protocol. The retained Matrix client has its own encrypted media implementation.

## Where waits belong

- **Before sending** — show the selection locally. Decoding or preparing a selected photo may take time. Never start a Friends upload simply because a file was selected.
- **At send** — capture the author, audience, client ID, attachment IDs, caption and quote in a pending row. Release the input once the local queue accepts it. Keep later rows ordered behind an unresolved transfer. A local preview cannot establish delivery.
- **During transfer** — keep the photo in place with progress. A retry can resume an acknowledged offset. Reconcile the same client ID with its receipt. Reuse the last sent file in its conversation when its ID, digest and size match. Capture the group audience at send time. Continue the queue after navigation. A failed upload must leave a way to recover or remove the row.
- **On receipt** — the Friends file API exposes complete files in 48 KiB chunks. Web reads up to four chunks concurrently per file and verifies the hash before displaying bytes. Mac and Web media checks revalidate the viewer after the read. Each client reserves at least half of the shared 900 chunk requests per minute for deliberate actions by limiting speculative reads. Other signed-in devices can still consume that allowance. Large audio and video require an explicit open above 4 MiB. Offscreen history should not eagerly trigger an entire gallery download. A future authorized thumbnail endpoint with dimensions could reduce first display time further.
- **When interrupted** — selected files stay in memory. A Web reload during upload requires reselection and preserves the recoverable message. A completed stage can be reconciled. iPhone pending media is session-local. This is not a disk-backed offline queue. Access changes and expired drafts must not turn into silent partial sends.

## Checks

Use the two-device browser fixture in `dev/device-chat-acceptance.mjs` to hold the first chunk, check the visible image and next draft, compare the decoded and displayed aspect ratios, and simulate a failed transfer. The direct-image browser fixture checks account changes. The desktop/Web acceptance reads original bytes across two isolated accounts. The iOS UI fixture exercises a received picture and document. For visual review, compare the same files at narrow and desktop widths and check a long filename, a map URL, dark mode, one-handed playback and a failed transfer.
