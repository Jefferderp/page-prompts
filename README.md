# Page Prompts

Run reusable prompts on a page, selection, Gmail conversation, X post, or YouTube transcript. One click runs the first preset and streams the answer in a movable, resizable popup or the Chrome side panel. Ask follow-up questions without leaving the tab.

## Load unpacked

1. Download the **[latest release](https://github.com/Jefferderp/page-prompts/releases/latest)** and extract the `page-prompts-<version>.zip` asset into a permanent folder. Use the release asset, not GitHub’s source archive.
2. In desktop Chrome 124 or newer, open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and select the folder containing `manifest.json`. If working from source, select `extension/` directly. No build step.
3. Open **Page Prompts → Settings** from the toolbar or the extension’s **Extension options**. Enter your connection, save and allow access to the API host.

For an update, replace the files in the same folder and click Reload on the extension card. Allow access to `mail.google.com`, `www.youtube.com` and `x.com` if Chrome asks. **Refresh existing Gmail, YouTube and X tabs** to load the buttons, and refresh any tab with an old popup.

## Appearance

**Settings → Theme** defaults to **Auto (system)**. **Match (page)** samples the CSS backgrounds behind the popup locally and adapts as the site changes. In Gmail, Match prioritizes the largest visible message body over the toolbar and sidebar. In the side panel, Match uses the captured page. Settings and unavailable pages use the system preference. Background images and video aren’t sampled. **Light** and **Dark** lock the mode.

Choose a primary for each mode: **Catppuccin Latte** or **Pure White** for light, **Catppuccin Mocha**, **Mocha Dusk** or **AMOLED** for dark. Your previous dark selection is preserved. Appearance changes save immediately without clearing the conversation.

**Popup starting position** sets the default left edge for sites without a saved position. The slider saves immediately and defaults to **25%** of the tab width. Use 0% to align left or 100% to align right.

Drag the title bar or resize the popup to save its layout for that hostname. New popups on the same host use your last adjustment, even after restarting Chrome. Existing popups stay put. Smaller windows temporarily constrain the layout to keep a 16 px margin where possible. **Forget all site positions** clears these overrides without changing the slider.

Only sites you adjust are recorded in local extension storage: hostname, coordinates and, if resized, dimensions. Subdomains are separate. Paths, query strings and fragments aren't saved. Incognito tabs and local files skip site layouts.

**Inactive popup opacity** defaults to **30%**. Each activation starts fully opaque, even if you keep reading the page. After you first hover over the popup or move keyboard focus into it, it fades only when both the pointer and keyboard focus are outside. Adjust the slider from 10% to 100% (no fading). The side panel stays opaque.

## On activation

By default, opening a new popup, choosing a different X post or activating the side panel immediately sends the source to your configured endpoint. Simply visiting a page, switching tabs or opening Settings does not.

- **Display → In-tab popup** (default) floats over the page without opening another window. It opens about one third of the viewport wide, up to 780 × 1080. Narrow windows prioritize a readable width. Scroll inside the conversation while the title bar, source and composer stay in place. Drag the title to move it or the lower-right grip to resize it. Activating an open popup on the same source restores full opacity without recapturing the page or sending another request. Streaming continues, and your conversation, draft, position and size stay intact. Each tab has its own conversation. Close with **×**; reloading the page also removes the popup. Choose **Side panel** to keep the results visible across pages or if a site blocks the overlay.
- **Close popup when the tab URL changes** (on by default) includes anchors, query parameters and in-page navigation. Turn it off to keep the original conversation when a site updates its URL without loading a new document. Full page loads still remove the popup.
- **Action → Run first preset** (default) runs **Summarize** unless you changed the preset order. Choose **Preview first** to review sensitive content before sending. Save changes to apply your choices.

## Connection

- **Endpoint** — one API base URL including any prefix, e.g. `https://api.openai.com/v1`, `http://localhost:1234/v1` or `https://your-server.example/api`. You can also paste the full Chat Completions or Responses URL. The selected format sets the suffix (`/chat/completions` or `/responses`); check the POST preview.
- **Model ID** — the exact string accepted by the server. No fixed model list or discovery requests.
- **API key** — raw key, without `Bearer`. Leave blank for keyless servers. Use HTTPS: plain HTTP exposes text and keys to anyone who can observe that connection.

The API must accept `stream: true` and system/user messages. Both SSE and a single JSON answer are understood. Responses requests set `store: false`. No automated retries or redirects. For X photos, choose a model and endpoint that accept image inputs. The request times out after five minutes.

## Request parameters

Expand **Settings → Request parameters** to adjust the model for all presets and follow-ups. Blank controls add nothing to requests, so existing configurations keep the provider’s defaults. Explicit zeroes are preserved. Use **Reset parameters**, then **Save changes**, to clear the visible controls.

- **Both formats:** temperature (0–2), Top P (0–1), max output tokens and reasoning effort. Try reducing temperature for more predictable summaries. Usually adjust only one sampling control at a time.
- **Chat Completions:** frequency and presence penalties (−2 to 2), integer seed and up to four stop sequences (one per line, spaces preserved). The token limit uses `max_completion_tokens`; select `max_tokens` for older servers. Reasoning uses `reasoning_effort`.
- **Responses:** uses `max_output_tokens` and `reasoning.effort`. Saved Chat-only parameters are retained but not sent.

**Reasoning effort** accepts `none`, `minimal`, `low`, `medium`, `high` or `xhigh`. Provider default omits the field; `none` explicitly asks the model not to reason. Support varies by model and server. If a request is rejected, clear optional values and try again. The output budget may include reasoning tokens and does not change the source size limit.

### OpenRouter routing

Under **Settings → Request parameters → OpenRouter routing**, choose **Lowest latency** for the shortest time to first token, **Highest throughput** for fastest generation, or **Lowest price** for cost. Use the plain model ID: Page Prompts sends `provider.sort` (`latency`, `throughput`, or `price`) in the request body without modifying the model. Remove any `:nitro` or `:floor` suffix before choosing a sort order.

For example, select **Lowest latency**, enter **60** tokens/sec and **0.5** seconds (500 ms), then save. This sends `"provider":{"sort":"latency","preferred_min_throughput":60,"preferred_max_latency":0.5}`. The positive numeric targets are independent and optional. [OpenRouter](https://openrouter.ai/docs/guides/routing/provider-selection) treats them as preferences, not guarantees; slower providers remain eligible as fallbacks.

Both API formats use these settings for prompts, follow-ups and regeneration. Leave all three controls at their defaults to omit `provider` entirely. Only set them for OpenRouter or a compatible proxy. Changing the endpoint origin starts with blank routing controls.

## Use

- **Web** — right-click a page or selected passage → **Page Prompts**, or click the extension’s toolbar button. Selection takes precedence. Page Prompts compares visible regions using prose, headings, paragraph structure and semantic landmarks. An embedded preview or a lone `article` tag does not automatically win. When several sections belong together, the extractor keeps their shared container. It reads open shadow roots and skips hidden or editable regions, forms and navigation. Extraction is local and runs only on activation. Ambiguous layouts, unrendered text, closed shadow roots, frames, viewers and browser-restricted pages can limit extraction. Use **Preview first** to check the result or select a passage to override it.
- **YouTube** — click **Page Prompts** in the action row below a desktop video. The extension may expand the description and open YouTube’s transcript. If no transcript or captions are available, the panel labels the description fallback. No audio is transcribed.
- **Gmail** — open an email and click **Page Prompts** after **More** (⋮) in the message toolbar. The subject and expanded message bodies can include quoted replies and signatures. Collapse messages or select a passage to narrow the input. The extension does not use Gmail’s API or download attachments.

- **X.com** — click **Page Prompts** at the end of the action row under a post or reply. The button captures the post followed by any visible quoted post, labeled separately with the author handle when available. It doesn’t open links or fetch missing text. Surrounding posts, replies, link previews and avatars are excluded. Photos come **after the text**, with the main post’s photos first. Quote labels identify the corresponding image numbers. Across both posts, each photo is included once; for more than eight unique photos, only the first four and last four are sent. Photo-only posts work too. Expand **Show more** first for long posts. Clicking the same unchanged post again keeps your answer and draft. Clicking another post starts a new conversation in the same popup or panel.

Site buttons appear automatically in both display modes and remain after closing the popup. The Chrome toolbar, **Alt+P** and right-click menu still work. On X, use the post button rather than page capture to target a single post.

Click the source row to see the full title, character count and captured text. **Preview first** puts the preset picker and **Run** inside the bottom composer. Alternatively type your own question and send it instead of a preset. The follow-up box appears as soon as the first request starts. Press Enter to send, Shift+Enter for a new line.

**Queue follow-ups** while an answer streams using Enter or **Queue**. Questions go to the model one at a time, in order, each with the previous answer in full. You can keep typing a draft while the queue runs. **Clear** removes waiting messages without stopping a running request. If you stop a reply or a request fails, the queue pauses. **Retry** repeats the interrupted turn before sending the waiting questions. To start over, use **↻ Use current tab** to clear the conversation and preview a fresh capture. Add, remove, edit or reorder presets in Settings.

**Regenerate** next to **Copy** replays the original request for that answer, including its source and preceding conversation, without reading the page again. Your draft stays in the composer. For an earlier answer, confirm before replacing it and removing later turns. Stopping a regeneration or encountering an error restores the original conversation.

**Live Markdown** formats answers as they arrive, including headings, nested lists, emphasis, quotes, tables, and code blocks. Wide tables and code scroll horizontally. Copy and follow-up context retain the original Markdown. The renderer displays raw HTML as text and never loads remote images. Only HTTP(S) links are clickable; they open in a new tab.

Click **■ Stop generating** at the lower right to cancel and keep the partial answer visible. Escape no longer stops generation.

**Summarize** asks for an overview followed by supporting details, with no fixed bullet limit. It asks for decisions and open questions in email threads. The new wording applies automatically if you kept the original name and instructions. Edited, renamed or removed presets stay as you left them.

The popup or panel holds a snapshot, not a live feed. Switching tabs does not silently replace it. Close the popup and reopen it to run on a different source, or activate the side panel again. **Use current tab** previews the popup’s own page (or the active tab for the side panel) without sending, where access is already granted. A new capture or saving the settings form clears the conversation. Changing only the theme does not. Inputs over 120,000 characters are clipped with a warning. For smaller context windows, select a shorter passage.

## Keyboard shortcuts

| Where | Shortcut | Action |
| --- | --- | --- |
| Browser | Alt+P | Activate on the selection or page |
| Browser | Alt+Shift+M | Open Settings |
| Before first reply | 1–9 | Select a preset by position |
| Before first reply | Ctrl+Enter | Run the selected preset |
| Popup or panel | / | Focus the composer |
| Composer | Enter or Ctrl+Enter | Send the question, or run the selected preset in preview |
| Composer | Shift+Enter | Insert a new line |
| Settings | Ctrl+S | Save changes |

On macOS use Option for Alt and Command for Ctrl. See **Settings → Keyboard shortcuts** for actual assignments. If a browser shortcut is taken, assign a different one at `chrome://extensions/shortcuts`. Result shortcuts require focus in the popup or panel. If Chrome keeps focus on the page, press F6 to cycle into the panel. Numbers and `/` type normally in the follow-up box. No page-level key listeners are installed.

## Privacy and permissions

- No analytics, intermediary service, synced storage or saved chat log. The browser stores settings, including the **unencrypted** key, in `chrome.storage.local` restricted to trusted extension contexts. A launch command can briefly hold selected text or a clicked X post in session memory. The site buttons do not receive the key or answer. The in-tab UI runs in an extension frame, isolated from the page. Only `panel.html` is web-accessible; the frame checks in with the injected script before loading settings. As with any overlay, the host page can obscure or remove it. Use the side panel if you prefer browser-owned UI.
- With the default action, opening a new popup, choosing a different X post or activating the side panel contacts your configured model server immediately. In **Preview first**, only **Run**, **Send** or **Regenerate** contacts it. It receives the source title and text, prompt, any attached X photos and follow-up history. When you send a post with photos, Page Prompts requests the selected images from `pbs.twimg.com/media/` without cookies, API credentials or a referrer. Images are sent inline, or as image URLs if downloading fails or a photo exceeds 3 MiB. In that case your provider needs access to the image URL. Follow-ups and regeneration include those same image inputs. The provider’s retention policy applies. Choose **Preview first** before activating on sensitive content. Web content and model output are untrusted; check answers before acting on them.
- **Gmail, YouTube and X only:** Page Prompts requests ongoing access to `https://mail.google.com/*`, `https://www.youtube.com/*` and `https://x.com/*`. A top-level script watches for the relevant toolbar, including during in-site navigation. Clicking the button does not grant Chrome’s `activeTab` permission, so the extension needs host access to open the popup and capture on demand. YouTube may receive a same-origin captions request during capture.
- **All other sites:** No scripts, styles or buttons are injected before activation. Opening Chrome’s context menu alone does not activate Page Prompts. The extension uses `activeTab` and `scripting` for on-demand access. Chrome grants optional API access by scheme and host, not port or path. You can revoke prior host grants in extension details.
- **Save page as:** Close the popup with **×** before saving; fading it is not closing it. On Gmail, YouTube and X the embedded button can still appear in saved HTML. To save without it, disable the extension and refresh the page first.

## Development

Manifest V3, JavaScript, no build step. The local Markdown lexer is [Marked 18.4.4](https://www.npmjs.com/package/marked/v/18.4.4) (`lib/marked.esm.js` and `LICENSE` vendored as `extension/marked.esm.js` and `extension/marked-LICENSE.txt`). Only the lexer is used; `markdown.js` builds DOM nodes directly. Tests use Node 22, Playwright Core, `/usr/bin/chromium` and isolated fixtures. The headed Linux test also uses Xvfb and xdotool; its native menu navigation targets English Chromium 151. No real account or API credentials needed.

```sh
npm ci --ignore-scripts
npm test
xvfb-run -a npm run browser
npm run zip  # Python 3; writes dist/page-prompts-<version>.zip
```

Set `EXT` to an extracted extension directory to exercise a release instead of the source. Site markup can change; if a button disappears, use the context menu with selected text.
