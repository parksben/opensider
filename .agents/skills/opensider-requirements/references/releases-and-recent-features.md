## Patch release 0.11.2

- Publish the accumulated per-session configuration, Feishu interaction/settings synchronization, connector emoji, and startup refinements as 0.11.2. Build all platform artifacts locally, publish checksums with GitHub Release, then install the local macOS arm64 build.

## Edit-resend and cross-end ordered conversation history

- Editing preserves only the prefix before the replaced user message; discard obsolete ACP bindings, queued messages, streams, artifacts and interactions. Never restore old snapshots into a new branch. Apply to both plugins and Feishu main/bound groups.
- UI-origin prompts for Feishu-bound sessions are executed by the same daemon queue as Feishu-origin prompts. Seed retained UI history with stable message IDs before the first cross-end turn, invalidate outdated ACP context when history adds missing UI messages, and rebuild from prior journal messages when needed. Same-session turns serialize; unrelated sessions remain parallel.
- Incoming Feishu messages scroll only the selected conversation when the scheduler accepts execution, not when queued or replayed. Acceptance carries stable message ID for deduplication.
- Add a branch revision to daemon task/event snapshots and a reset endpoint for group/main journal history. Reset only idle queues (reject concurrent reset), clear old ACP context, and ignore obsolete revisions in the panel. Non-Feishu edit resets clear provider bindings and reject retired ACP replay.
- Delivery changed by user request: after verification publish browser v0.11.3 and VS Code v0.6.3, then locally install both releases.

- Daemon turns use a fresh ACP session and reconstruct prior conversation from the ordered journal (existing context budget applies), avoiding stale shared ACP persistence or session/load fallback. This intentionally prioritizes cross-end history correctness over reuse; retained user/assistant history is canonical, while transient tool traces are not replayed to the Agent.

## Release 0.11.3

Publish verified conversation branch isolation, ordered UI/Feishu history and accepted-message scrolling using local multi-platform builds; install macOS arm64 locally.

## Feishu/UI concurrency hotfix (2026-12-30)

- A Feishu-bound session can run a Feishu-origin turn while the panel sends, queues or stops messages; panel actions must act on the same daemon queue that owns the running turn. Send now interrupts the active turn and drops daemon-queued tasks before submitting the new message; Stop cancels the active turn, clears queued daemon tasks and both ends observe idle. The panel never assumes the interruption succeeded before the daemon acknowledges it.
- Panel sends must not fail silently: the daemon accepts prompts while another session or a queue operation is in flight, and a rejected send keeps the error visible instead of silently dropping the optimistic message.
- Daemon queue state must self-heal: a task panic or an orphaned running flag must not wedge a session queue. Every exit path clears running and a watchdog recovers stuck queues.
- The daemon journal revision is authoritative: the panel stops bumping its local revision optimistically on edit-resend and checkpoint restore, and adopts the revision returned by the daemon.
- Both plugins (browser and VS Code) ship the fix as patch releases.

## Release 0.11.4

Publish the Feishu/UI concurrency hotfix that keeps daemon cancel and panel prompts responsive under in-flight turns, via local multi-platform builds; install macOS arm64 locally.

## Single conversation runtime (2026-12-30)

- Every conversation — panel-only and Feishu-bound alike — executes in the connector daemon: one queue, one journal, one interaction coordinator and one turn state machine. The extension Host no longer runs ACP turns; it keeps agent detection, model/mode/option catalogs, title generation and UI state, and relays daemon events. Feishu connectors only relay messages in and out.
- Panel sends, send-now, stop, edit-resend, regenerate and checkpoint restore use the same daemon commands for every session. Panel journal revisions are authoritative for panel-only sessions too, and daemon journals resync to a reopened panel.
- The daemon is installed and kept running even when Feishu is not configured, so turns keep running with the browser or VS Code closed.
- Steering (Host-ACP-only) is replaced by the queue plus send-now interrupt. Permission, question and plan prompts use the daemon interaction cards for every session; workspace mode auto-approves file-edit permissions and unattended auto-answers questions and plans.
- Auto artifacts in the browser panel are collected by the daemon from the workspace outputs directory per turn.

## Release 0.11.5

Publish the single conversation runtime (panel and Feishu conversations execute in the connector daemon) using local multi-platform builds; install macOS arm64 locally.

## Cross-end queue and interrupt consistency (2026-12-30)

- All queued messages — whether sent from the panel or from Feishu — live in the daemon queue and are rendered by the panel in the same queue list. A Feishu message that arrives while a turn is running is listed as a queue entry, never as a pending chat bubble.
- Send now interrupts the running turn, promotes that queued message to the front of the daemon queue and keeps every other queued message (from either end) queued in order afterwards.
- Stop cancels the running turn and clears the pending queue; both the daemon queue and the panel's queue list end up empty.
- Queued entries can be sent now, reordered and removed from the panel queue list; editing is offered for panel-originated entries only. The daemon queue stays authoritative and a reopened panel restores the queue list from it.
- Any change touching the conversation pipeline must complete the full conversation lifecycle verification before a release: queueing, send now, stop, restore checkpoint, edit-resend, cross-end panel/Feishu interrupt and continue flows, panel reload and archive/state restore.

## Idle-based execution timeout (2026-12-30)

- A conversation turn must not be aborted because of wall-clock duration. The timeout only cancels a turn after 5 minutes without new streamed output, tool activity or interaction progress, so long-running tasks with continuous output can finish.
- Waiting for a user's permission, question or plan answer pauses the idle timeout until the interaction resolves.

## Release 0.11.6

Publish cross-end queue mirroring (Feishu entries shown in the panel queue list), the idle-based turn timeout, and the pinned option / per-conversation model fixes; build locally for six platforms and reinstall locally.

## Composer capabilities follow the selected conversation (2026-12-30)

- Opening or switching to a conversation must keep every composer capability visible and usable for that conversation's agent and model: agent switcher, model picker, reasoning-effort option, engine mode switch and permission mode switch. Engines that advertise reasoning effort per model (OpenCode) must show the effort option as soon as the conversation's own model is restored, without the user re-picking the model.
- Every change touching the composer, agent connection, model/option discovery or session switching must pass the composer capability regression checks (agent switcher, model picker, effort option, agent mode switch, permission mode switch) before release.

## Agent-initiated switching for Agent / model / effort / engine mode / permission (2026-12-30 continued)

- The Agent must be able to switch its current conversation's Agent, model, reasoning effort, engine mode and permission mode through the injected session configuration context and the `sessions switch` CLI (`--agent`, `--model`, `--effort`, `--mode`, `--permission`). `sessions config` and the injected context must show the current Agent/model/options/mode/permission, the permission values, and available engine mode ids when known; invalid permission values or unavailable mode ids are rejected with a clear error.
- Switching from either the UI controls or the Agent's tool updates the panel UI immediately (agent/model/effort/mode/permission controls and per-session state), while the currently running turn keeps its bound Agent/model/effort/mode/permission and is not interrupted; the new configuration takes effect from the next turn, including turns already waiting in the session queue.
- Feishu-bound sessions and panel-only sessions share the daemon-owned desired session configuration, so an Agent-initiated switch persists even when the panel is closed and is adopted by the panel when it reopens.

## Daemon session attribution and tool discoverability (2026-12-30 continued)

- Page takeover must keep working for conversations executed by the connector daemon: workspace browser commands written by a daemon turn are attributed to that conversation's local session id, the tab-control list keys on the same id, and the side panel shows the held pages for the selected conversation. Turn completion parks the hold and late commands do not re-take the tab.
- Every capability exposed to Agents must have a discoverable CLI path and clear failure mode. `sessions help`/`--help` and `sessions config` expose the remaining flags (`--mode`, `--permission`) and available values. Session config/switch work without the panel open; session management commands (list/get/create/update/delete) fail fast with a clear error when the OpenSider Host or panel is not reachable instead of waiting for a long timeout.
- Daemon-run turns must never be interrupted by switching an Agent/model/effort/mode/permission; the switch applies to the next turn, including queued tasks, and the composer controls update immediately.


## Release 0.11.7

Publish Agent-initiated switching for Agent, model, reasoning effort, engine mode and permission mode with immediate next-turn UI sync, restored page takeover lists for daemon conversations, and fast-failing session management commands with discoverable CLI help.

## UI polish: list states, hairlines, card actions, and scheduled-task detail page

- All list pages (Agents, Connectors, Scheduled tasks, Quick commands) use the same disabled language as the Agents page: a disabled card is slightly faded/grayscale as a whole.
- Clickable elements share a neutral hover state (lighter neutral gray) and active state (slightly heavier neutral gray) with no color hue. Session rows keep their pseudo-element implementation rather than switching to a background utility.
- Clickable elements keep the default cursor; do not show a pointer hand on hover.
- Every 1px hairline border is rendered as a 0.5px inset box-shadow instead of a CSS border: cards, inputs, separators, menus, table cells, editor/preview chrome and selection UI included. The composer input is the explicit exception: its border stays 1px in both idle and focus states.
- Scheduled-task execution history: the two content column header bars have no bottom rule. The left history list defaults to 160px, is at least 160px, never exceeds 50% of the content width, and its drag clamping adapts to that range. Its row hover/active styling follows the session list.
- Opening a scheduled task from the task list follows the artifact-preview/fullscreen-editor interaction model: in the browser side panel the clicked row stays selected and the detail page opens in an independent browser tab; in the detached panel window the detail opens as a full-screen page inside the window with no right menu rail (the content area sits 4px from the viewport edge).
- Connector cards: action icon buttons have no gap between them; the action group has 24px spacing to the content and to the switch, and buttons exist only while the card is hovered (removed from layout and margins otherwise, while the switch keeps at least 24px from the content). Built-in connectors also expose the edit button, never show a delete button, and delete icons use the danger color.
- Quick-command cards: content, hover-only action buttons and the switch sit on one row, vertically centered in the card, with 24px between each group.
- Scheduled-task cards keep their current layout; only the bottom-right action buttons are shown on card hover.

## Conversation latency and context-usage ring reliability (2026-12-30 continued)

- The composer context-usage ring must reliably appear whenever the Agent reports `usage_update`, including OpenCode conversations and after panel reload/reconnect; streaming bursts and large persisted histories must not drop it.
- After an Agent tool finishes, the “waiting for the agent” gap must stay minimal: state mirroring, local persistence and daemon→Host event delivery must not block or drop streaming updates behind multi-megabyte full-state rewrites.
- Persisting checkpoints during a running turn must only serialize and transfer the sessions that actually changed; unchanged (including pinned large) sessions must not be rewritten or resent on every checkpoint.

## Context usage persistence and mirror reload behavior (2026-12-30 continued)

- Context usage per conversation is persisted with the mirrored state so reopening a panel still shows the last reported ring until the Agent sends a newer `usage_update`.
- Reopening a panel must not re-upload an unchanged giant history to the Host mirror; stale null mirror replays are not treated as an empty Host.

## Scheduled-task idle timeout (2026-12-31)

- A scheduled-task run must be cancelled only after a continuous period of silence (default 5 minutes) with no streamed output, tool activity or Agent interaction request, not after a fixed wall-clock duration from prompt start; long tasks that keep producing output or tool updates must be allowed to finish.
- When the idle watchdog fires, the run still records `execution timed out`; a user stop still records `run interrupted`.

## Feishu group ordering and scheduled-task detail header

- The Feishu group settings list sorts on load by each bound group's last completed conversation time (latest assistant reply; fallback to binding timestamps), newest first with a deterministic tie-break. After the page has loaded, incoming conversation or binding updates must not reorder existing cards; newly discovered groups append and removed groups disappear. Search filtering preserves the frozen order.
- The scheduled-task detail page opened in an independent browser tab from the side panel has no Back button in its top bar; users close the browser tab directly. The detached panel window full-screen detail keeps its Back button.

## Connector delete popover and run-history splitter width

- Deleting a custom connector uses the same adjacent confirmation popover as scheduled-task deletion, anchored to the delete button. The confirmation copy states the connector name and that its saved credentials, instructions and configuration are permanently removed and cannot be undone.
- In the scheduled-task detail page, the draggable divider between the run-history list and the detail pane is 0.5px at rest and on hover; while dragging, the highlighted bar expands to 3px.

## Non-clickable connector and quick-command cards

- Connector and quick-command list cards are not clickable: clicking the card body no longer opens editing or detail views. Editing, configuration and other actions stay behind their explicit buttons (including the hover Edit action).

## Feishu event consumer lifecycle and consecutive queued messages

- Consecutive Feishu group messages sent while a turn is running must both enter the daemon's conversation queue in order (and appear in the panel queue), rather than the second message being lost.
- Feishu event consumers must never outlive their daemon: shutdown, restart or Feishu reload stops the child `lark-cli event consume` process trees and waits for them; stale consumers left by a crashed daemon are cleaned up before new consumers start.
- Sandboxed verification hosts must not install or replace the user's OS daemon service; they run a sandbox-local daemon with the sandbox home.

## Live CoT stage height stability

- While a turn is live, the stage below the user message must only grow: every new streamed chunk, thought block, tool card or step replacement may raise its height, but a later shorter step must not shrink it or move history and the user message back down. The pending “Thinking” placeholder and the live assistant message share a monotonic minimum height for that turn.
- When the turn ends, the live minimum height is released once so the message settles to its actual folded height. Finished turns are no longer kept staged until the next user message; opening historical conversations never adds a live stage.


## Composer border, fade overlap, and quick-card hover stability

- The composer input border stays 1px (idle and focus) rather than using the 0.5px hairline treatment; the running progress border keeps its existing conic treatment.
- The transcript's bottom fade mask must never paint over the composer: when message content scrolls and the bottom fade is visible, the composer's top border must remain visible.
- Quick-command list cards must not change height on hover or when their hover-only edit/delete actions appear. The content block, action buttons and switch stay vertically centered in the row; cards without a last-used timestamp keep the same minimum row height whether or not an action button is present.

## ACP Agent catalog, guided installation, and first-run onboarding (2026-12-31)

- Both the browser and VS Code plugins list the union of the official ACP registry (`https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json`), existing built-in profiles, and locally detected/configured Agents. Deduplicate only through verified canonical aliases; preserve existing local provider IDs, launch behavior and enabled/disabled preferences.
- Startup uses an embedded verified snapshot plus the last-known-good per-plugin cache immediately; background refresh runs at most once per 24 hours with bounded requests. Offline or registry errors retain the last-known-good catalog and never remove local Agents. Current official icons are bundled locally; future/unknown entries use a generic icon and remote SVG is never rendered inline.
- Catalog listing, installation, platform support, enablement, daemon resolvability and recent usage are distinct states. Only installed, platform-supported and enabled Agents are runtime candidates for auto-connect, composer/Agent selection, automation, session config and enable-count guards.
- Uninstalled catalog entries show `一键安装` when at least one installed, enabled, platform-supported Agent resolvable by the daemon can act as a helper; the currently selected/connected provider need not be ready. When no helper exists, the entry shows `安装教程` instead of a muted `未安装` label. Platform-unsupported entries are non-actionable.
- The installation guide creates a separate ordinary conversation explicitly bound to the helper provider and submitted through the daemon conversation path. It does not interrupt existing turns or modify the source conversation. Registry metadata is untrusted reference data; the helper verifies official installation docs and guides the user, and no remote install command or npx/uvx probe is executed automatically.
- Installation completion is confirmed only by fresh local detection. After confirmation the user is offered to switch the installation-guide conversation (never the source conversation silently) to the installed Agent; declining keeps the helper. For a new user, successful detection auto-connects the new Agent and returns to the conversation.
- Tutorial modal for entries without a helper uses verified official CLI installation docs (or a safe fallback when no verified URL exists): buttons `打开官方安装文档`, `安装完成，重新检测`, `关闭`, and steps: 1. 按官方文档安装 Agent CLI。2. 按需完成配置或登录。3. 返回 OpenSider，重新检测并连接。
- During tutorial/Agent-assisted installation, fresh local detection polls every 5 seconds for at most 10 minutes, coalescing scans, avoiding repeated registry fetches or install probes, cleaning timers, and restoring the original deadline/context across panel reload. Authentication/configuration failures keep useful errors and keep detecting without reconnecting the same failed CLI on every tick; manual retry resets the attempt.
- First-run onboarding waits for hydration, replay readiness and a healthy completed Host scan. It tries installed/enabled Agents (remembered first, then recent/stable order) once per automatic cycle, advancing on failure and stopping on user cancel; if all candidate connections fail, show actual errors instead of claiming no CLI. If no usable local CLI exists, show a modal at most once per panel open/refresh with: `当前未找到可连接的 Agent CLI。你可查看 OpenSider 支持的 Agent 清单，按官方教程安装对应 Agent CLI。安装完成后即可开始使用。` Buttons `查看支持的 Agent` / `稍后`; confirm navigates to the Agents page, later does not loop. Missing/error/host-loading/catalog-loading/scanning states never count as no CLI, and the existing missing-Host recovery remains.
- Agent page order sorts usable installed entries first, then remaining installed, then uninstalled; within groups actual last daemon task-start time descending, then stable name/ID tie-break. Usage is persisted per plugin for both panel and Feishu tasks; selection/probe/title generation/queued-not-started tasks do not count. The visible list order is computed only when entering the Agents page and freezes for the page lifetime, matching Feishu group settings: live usage/status/progress/install/catalog updates patch rows in place without reordering or moving icons; newly discovered entries append, removed entries disappear, filtering keeps frozen order, and re-entering the page re-sorts from fresh data.

## Session state preservation and recovery (2026-12-31)

- A partial panel cache or older panel state must never delete Host-mirrored sessions. Host full and patch saves preserve existing sessions absent from the incoming state; deletion is honored only through the explicit session-deletion signal (`removedSessionIds` in the browser Host, `deletedSessions` tombstones in VS Code).
- A local cache that contains a strict subset of Host history must yield to the richer Host mirror, and missing history-bearing sessions are merged without overwriting live local sessions or running turns. A stale replayed mirror must not reset panel UI state (drawer pin, active tab, draft) or unarchive ordinary archived sessions when the missing history is already represented locally; only metadata-only recovery placeholders are upgraded in place from host transcripts.
- Daemon journals remain the last-resort recovery source for bound conversations if the panel index is lost.

## Session deletion durability (2027-01-01)

- Deleting a local session must stick across panel refresh/reopen even when the Host mirror or the background service worker still holds a pre-deletion snapshot. Deletions are persisted as tombstones (`deletedSessions`, id → ISO deletion time, pruned after 30 days) alongside the existing explicit `removedSessionIds` signal for older Host compatibility.
- Host and panel hydration must never resurrect a tombstoned session from a stale mirror, recovery replay or partial cache; sessions updated after their tombstone (explicitly recreated) survive. Tombstoned sessions are removed from the Host index and their body files are cleaned up by the normal orphan pass.
- Mirror writes carrying a deletion must not wait for asynchronous IndexedDB/storage writes: closing or refreshing right after deleting still delivers the deletion to the Host.
- Feishu journal-derived `feishu-group-*` sessions also obey deletion tombstones: journal events at or before the deletion time cannot recreate or merge back into the deleted session, and deleting a group session clears its journal even when no local binding remains. New journal messages after the deletion time may still create a fresh external-group session; active bindings and the Feishu main session keep their journal recovery behavior.

## Agent availability refresh and UI/form polish (2027-01-01)

- Agent availability in the Agents page tracks the machine in real time: uninstalling a CLI and re-entering or refocusing the Agents page triggers a fresh local scan (and stale resolved command caches are discarded), so the row falls back to the existing one-click install or install tutorial action instead of showing a working toggle. Reinstalling the CLI restores it without restarting the Host or clearing data manually.
- Navigation puts Agents directly under Sessions, moves the group-chat settings entry just above Settings without a divider, replaces its Feishu logo with a message-bubble group-chat icon modeled on lucide `messages-square`, and redraws the connector icon as a two-tone plug shaped after lucide `plug`, tilted from lower-left to upper-right with accent seam and cord-collar details so it does not read too thin. Both new icons are scaled to match the visual bounds and stroke weight of the other 28px rail icons instead of filling the full viewBox.
- The Agents page no longer shows a connection progress card; connection progress stays only at the bottom of the chat composer.
- Scheduled-task Cron descriptions now cover the complete accepted 5-field grammar (named months/weekdays, month filters, DOM/DOW OR semantics, lists/ranges/steps and multi-time schedules) while still falling back to the raw expression for expressions that cannot be described naturally.
- Scheduled-task Message delivery is one multi-select dropdown combining the Bot and every group chat, with a check icon for selected rows instead of checkboxes; the persisted `notify` structure stays compatible with existing jobs.
