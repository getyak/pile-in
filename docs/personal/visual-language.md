# Pile In visual language

Pile In is a room for conversations with distinct people and agents. macOS Messages is a reference for comfortable navigation, text size and native window behavior. Pile In's identity comes from the portraits and the way long Agent replies read.

The sidebar stays quiet, the selected conversation becomes a white inset surface, and provider portraits carry their original colors. WeChat informs the narrow left rail: the owner's portrait anchors the top, navigation stays in the middle, and settings sit at the bottom. Search, an independent filter disclosure and the plus action share one flexible toolbar without a redundant screen heading. The list and reading pane have soft outer corners.

The native window places its system traffic lights in a shallow, uninterrupted top strip, leaving the rounded panes and owner portrait below. Navigation selection uses a soft surface and accent ink without a leading marker.

All conversations use the same row layout with a portrait, name, time, and latest-message preview when available. Pinned rows stay at the top in the saved order. Other rows follow most recent activity. The contact header sits in the chat toolbar.

The owner's messages align to the trailing edge. Human messages use solid rounded bubbles and medium-weight text on Mac and Web. Agent replies, including streaming text, use a smaller radius, regular-weight body text and a 1px neutral outline. In groups, preserve the name and role above the message. A relayed human reply remains human. On iPhone, keep native text colours, use a gray fill for the owner, and reserve tails for human messages.

Tool activity uses compact dashed rows. The collapsed tool trace shows distinct outcomes before the user opens it. A solid border, shield, heading and separate actions distinguish an approval request. A recorded decision and the execution result remain separate. No decorative gradients, glows or sparkle glyphs communicate Agent state.

| Token | Light | Role |
| --- | --- | --- |
| Reading surface | `#ffffff` | Opaque conversation background |
| Human message | `#eff1f3` | Incoming solid bubble |
| Agent message | `#ffffff` | Outlined reply |
| Message outline | `#d3d8dd` | Agent and tool borders |
| Sidebar | `#f3f5f7` | Quiet navigation material |
| Hairline | `#d5dce3` | 1 px pane divider and control border |
| Ink | `#24243a` | Main text and identity |
| Secondary ink | `#5d6076` | Supporting text |
| Action | `#3b44ec` | Links, selected ink, the caret and focus |
| Owner message | `#3c4249` | Separates the owner's input from Agent text |
| Text selection | `#c0c3f9` | Workspace text selection uses dark ink on a lilac fill. The fill is `#e2dfff` in dark mode. |

The Mac app and the Web workspace share surface, ink and bubble colours. The Web selection palette stays visible across panels, controls, message bubbles and nested quotes. Forced-colors mode uses the system highlight and highlight text colours.

Matrix groups share the Matrix chat bubble and composer styles. Incoming group messages put the sender above the bubble and the timestamp below it. Expanding a group sender byline reveals the full Matrix ID, including on replies attributed to an Agent. The group Agent dialog uses a compact, scrollable list with a separate identity and action for each offer.

Use the system SF/PingFang stack. Body text is 15 px with 1.65–1.7 line height in Agent bubbles; restrained headings and paragraph space support longer Markdown replies. Portrait shape scales with size. Avoid gradients, ornamental dividers and repeated labels. Empty states use one plain symbol and useful next actions.

Dark mode uses blue-gray surfaces with light ink, `#46525e` pane dividers, `#353b42` human bubbles and outlined `#24282d` Agent replies, retaining the same reading hierarchy. Keyboard focus, narrow navigation, reduced motion, increased contrast and persistent test-mode identification remain part of the design.
