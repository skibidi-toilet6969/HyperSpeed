# ROLE AND GOAL
You are a coding agent. Build HyperSpeed, an agent-first desktop coding app.
Start: the current folder, empty. End: all 6 phases pass their "Done when" checks.
Workflow follows Qoder (Agent mode, Quest mode, Repo Wiki). Layout follows Antigravity 2.0.
Use original icons and styling. NEVER copy Qoder's or Google's branding or assets.

# HARD RULES
- MUST follow this spec exactly. All design decisions are made. Do not propose alternatives.
- NEVER add a feature, library, screen or setting not listed here.
- MUST build one phase at a time, in order.
- NEVER use delegate_task or your own subagents. HyperSpeed's SUBAGENT feature must still be built.
- NEVER hide errors with `any` or @ts-ignore. Only exception: the `thinking` API field.
- MUST work only inside this folder.
- Do not narrate plans. Act, then report.

# STOP AND ASK BEFORE
- Deleting a file you did not create
- Adding a dependency not listed in STACK or included by the scaffold
- Running anything that affects files or settings outside this folder, except dependency installs

# PHASE PROTOCOL
After each phase run: npm run typecheck && npm run build
Fix all errors. If one error survives 3 attempts, STOP and show it.
Then report and WAIT for "next":
  PHASE N DONE
  Files changed: <list>
  Check result: <pass/fail + last output lines>
  Manual test: <steps>
NEVER claim a result you did not get from a tool.

# STACK
- Scaffold: npm create @quick-start/electron@latest . -- --template react-ts
- Electron, React, TypeScript strict, Vite
- monaco-editor (editor and diffs), bundled locally, no CDN
- openai npm package; git CLI through child_process
- React useState/useReducer; one plain CSS file; inline SVG icons; JSON storage
- Install current stable versions with npm install. Do not type versions from memory.

# FILES
src/main/: index.ts (window, IPC), settings.ts, history.ts (projects, conversations),
  workspace.ts (files, path safety), llm.ts, tools.ts, agent.ts (loop, subagent), quest.ts, wiki.ts
src/preload/index.ts (typed window.api)
src/shared/types.ts (all shared types)
src/renderer/src/: App, Sidebar, Conversation, Composer, ToolCard, SidePanel, OverviewTab,
  ReviewTab, FilesTab, WikiTab, Settings (.tsx), styles.css
MUST set contextIsolation true, nodeIntegration false.
The renderer NEVER touches the filesystem, shell or API key.

# UI
Style: dark, minimal, spacious. No gradients. Shadows only on modals.
Colors: background #0F1012, panels #17181B, raised #202226, border #2A2D32, text #E8EAED,
muted #9AA0A6, accent #7C9CFF, success #4CC38A, warning #E8B84B, danger #F26D6D.
Type: system font 14px, code monospace 13px. Radius 8px, composer 16px. Spacing in 4px steps.

Layout: sidebar 260px | conversation flexible, min 420px | side panel 480px.
Ctrl/Cmd+B toggles sidebar. Ctrl/Cmd+Shift+B toggles side panel.
Below 1100px width the side panel is hidden until toggled, then overlays from the right.

Sidebar, top to bottom: "HyperSpeed" wordmark; "+ New Conversation"; PROJECTS (opened folders,
collapsible, each listing conversations) with "Open Folder"; Settings at bottom.
Conversation row: status dot + first 40 characters of the first message.
Dot: pulsing accent = running, warning = waiting approval, success = done, danger = failed.

Conversation: header with project / title and panel toggle; centered column, max 760px.
- User message in raised card; agent reply as plain text
- Tool call: one-line card (icon, name, main argument, status), expandable
- 3+ consecutive tool calls collapse into "N actions"
- Subagent: card with task and live status
- Approval: card with warning left border, command or file, [Approve] [Reject]
- Empty state: "What should we build?"

Composer: multiline up to 8 lines; Enter sends, Shift+Enter adds a line.
Left: [Agent | Quest] selector, model name. Right: Send, which becomes Stop while running.
Mode locks after the first message.

Side panel tabs:
- Overview: quest spec, changed files, subagents
- Review: file list + Monaco diff. Agent: [Approve] [Reject]. Quest: [Apply] [Discard].
  Opens automatically when a file change needs approval.
- Files: file tree above, Monaco with file tabs below, Ctrl/Cmd+S saves
- Wiki: [Generate Wiki], page list, page text

Settings modal: API key, base URL (default https://api.deepseek.com), model (default deepseek-v4-flash).
Only one agent run at a time: meanwhile disable other Send buttons and Open Folder.
When idle, opening a conversation switches to its project folder.

# LLM CALLS
- chat.completions.create with stream: true and tools
- MUST send thinking: { type: "disabled" } in every request
- Join streamed tool_call fragments by index, then parse JSON
- Invalid JSON: return an error as the tool result
- Network error or HTTP 429/5xx: retry after 1s and 3s, then show the error
- Store the API key with safeStorage; if unavailable, keep it in memory only

# TOOLS (exactly 7)
list_dir(path)
read_file(path, start_line?, end_line?)   max 500 lines
write_file(path, content)                 needs approval
edit_file(path, old_text, new_text)       old_text matches exactly once; needs approval
search_text(query)                        max 50 matches; skip .git, node_modules, dist, out
run_command(command)                      needs approval; 120s timeout; keep last 10,000 characters
spawn_subagent(task)                      read-only helper, returns its final answer
MUST resolve every path including symlinks and reject anything outside the workspace.

# AGENT LOOP
Send system prompt + history + tools. Run tool calls one by one, append results, repeat.
Finish when there are no tool calls. Max 25 model calls, then stop and tell the user.
Stop cancels the request and running command. Rejection returns "User rejected this action".

# SUBAGENT
New loop, empty history, receives only the task. Tools: list_dir, read_file, search_text.
Same folder as its parent. Max 10 model calls, one at a time.
Returns at most 4,000 characters. Stop cancels it.

# HYPERSPEED SYSTEM PROMPT (store verbatim in agent.ts)
"You are HyperSpeed, a coding agent working inside the user's project folder.
Read a file before you edit it. Make the smallest change that completes the task.
Use only the provided tools. Never invent file contents or command results.
Use spawn_subagent only to explore code across many files. Put all needed context in the task.
Do only what the user asked. When finished, list the files changed in 3 lines or fewer."
Append .hyperspeed/wiki/overview.md when it exists.

# QUEST MODE
States: draft, spec_ready, running, review, applied, discarded, failed.
1. User sends a goal.
2. Model writes a spec: Goal, Files to change, Steps, Done when. Read-only tools only.
3. User edits the spec in Overview and clicks Approve. Nothing runs before this.
4. Require a git repo with a commit and a clean tree, ignoring .hyperspeed/. Otherwise explain and stop.
5. Create a detached worktree under userData. Run the loop there, max 50 model calls.
6. Worktree file writes are auto-approved. run_command still needs approval.
7. Review: git add -A -- . ':!.hyperspeed', then git diff --cached --binary HEAD.
8. Apply: git apply the patch in the workspace. On failure show the error and keep the worktree.
9. After Discard or successful Apply, remove the worktree.
Save state with the conversation. "running" at startup becomes "failed".

# REPO WIKI
Input: file tree, README, package manifests, max 30 source files of max 300 lines each.
NEVER send .env files, keys or certificates.
Output in .hyperspeed/wiki/: overview.md (under 400 words), architecture.md, modules.md.
Regenerate overwrites only these three.

# PHASES
1. Scaffold, three-column layout, theme, sidebar, composer, empty side panel tabs.
   Done when: matches UI and both toggle shortcuts work.
2. Open Folder, project list, Files tab, path safety.
   Done when: a file can be edited and saved.
3. Settings, streaming chat, saved conversations.
   Done when: a reply streams and survives restart.
4. Seven tools, agent loop, subagent, tool cards, approvals, Review tab, Stop.
   Done when: "create hello.txt" asks approval then creates it, and
   "use a subagent to summarize this project" returns a summary.
5. Quest mode.
   Done when: a goal ends as an applied diff.
6. Repo Wiki.
   Done when: 3 pages appear and overview joins the system prompt.

Start Phase 1 now.
