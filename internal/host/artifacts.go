package host

import (
	"encoding/json"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/parksben/opensider/internal/log"
	"github.com/parksben/opensider/internal/paths"
	"github.com/parksben/opensider/internal/pick"
	"github.com/parksben/opensider/internal/protocol"
	"github.com/parksben/opensider/internal/watch"
)

const (
	pageCommandTimeout = 30 * time.Second
	autoArtifactLimit  = 30
	turnMentionsLimit  = 256
)

func (h *Host) handleWorkspaceCommand(command protocol.BrowserCommand) {
	sessionID := h.commandSessionID(command)
	if command.Method == "requestUserTakeover" {
		h.handleUserTakeover(command, sessionID)
		return
	}
	if command.Method == "requestUserInput" {
		h.handleUserInput(command, sessionID)
		return
	}
	h.armPageCommandTimeout(command)
	msg := map[string]any{"type": "browser.command", "command": command}
	if sessionID != "" {
		msg["sessionId"] = sessionID
	}
	h.send(msg)
}

func (h *Host) armPageCommandTimeout(command protocol.BrowserCommand) {
	h.mu.Lock()
	if h.pageCommandTimers == nil {
		h.pageCommandTimers = map[string]*time.Timer{}
	}
	if h.pageCommandSettled == nil {
		h.pageCommandSettled = map[string]bool{}
	}
	if t := h.pageCommandTimers[command.ID]; t != nil {
		t.Stop()
	}
	delete(h.pageCommandSettled, command.ID)
	id := command.ID
	method := command.Method
	h.pageCommandTimers[id] = time.AfterFunc(pageCommandTimeout, func() {
		if !h.settlePageCommand(id) {
			return
		}
		_ = watch.WriteCommandResult(protocol.BrowserResult{
			ID:     id,
			OK:     false,
			Method: method,
			Error:  "page command timed out waiting for the extension",
		})
		log.Log("page command timeout " + id)
	})
	h.mu.Unlock()
}

func (h *Host) settlePageCommand(id string) bool {
	if id == "" {
		return false
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.pageCommandSettled == nil {
		h.pageCommandSettled = map[string]bool{}
	}
	if h.pageCommandSettled[id] {
		return false
	}
	h.pageCommandSettled[id] = true
	if t := h.pageCommandTimers[id]; t != nil {
		t.Stop()
		delete(h.pageCommandTimers, id)
	}
	return true
}

// commandSessionID 为工作区命令（browser 工具与人工接管/提问命令）推断来源会话：
//
//  1. 先看命令 id：Agent 写命令文件时，id 就在它的工具调用里（title 的文件路径或
//     rawInput 的正文）。多会话并行时这是唯一可靠的线索——两个进程都在跑，光看
//     「谁在跑」根本分不出来，用户报过的「B 会话的产物进了 A 会话」就是这么来的。
//  2. 再退一步看谁最近碰过 `browser/commands`（Agent 可能用 shell heredoc 写文件）。
//  3. 都认不出时回到旧口径：恰好一个进程在跑一轮就是它；都没有在跑时，如果只有一个
//     进程持有会话，也认作它（收尾阶段的工具）。两个以上候选或无法判断时返回空——
//     侧栏对空标注只会退回「唯一运行中」启发式（见 App.tsx 的 artifacts 分支），
//     宁可丢也不标错。
func (h *Host) commandSessionID(command protocol.BrowserCommand) string {
	if sid, ok := h.runtimeMentioning([]string{strings.ToLower(command.ID)}, commandIDTrailTTL); ok {
		return sid
	}
	if sid, ok := h.runtimeMentioning([]string{"browser/commands"}, commandIDTrailTTL); ok {
		return sid
	}
	if sid := h.daemonCommandSessionID(command.ID); sid != "" {
		return sid
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	running := ""
	runningCount := 0
	active := ""
	activeCount := 0
	for _, runtime := range h.runtimes {
		sid := runtime.client.GetSessionID()
		if sid == "" {
			continue
		}
		active = sid
		activeCount++
		if runtime.prompting {
			running = sid
			runningCount++
		}
	}
	if runningCount == 1 {
		return running
	}
	if runningCount == 0 && activeCount == 1 {
		return active
	}
	return ""
}

// daemonCommandSessionID asks the single conversation runtime which local session
// recently mentioned this page command. Daemon turns run outside this process, so their
// tool-call trail is not in h.runtimes; without this lookup page commands lose their
// session attribution and the tab-control banner never appears.
func (h *Host) daemonCommandSessionID(commandID string) string {
	client := h.connectorDaemonClient()
	if client == nil {
		return ""
	}
	raw, err := client.CallTimeout(500*time.Millisecond, "feishu.resolveCommandSession", map[string]any{"commandId": commandID})
	if err != nil || len(raw) == 0 {
		return ""
	}
	var data struct {
		SessionID string `json:"sessionId"`
	}
	if err := json.Unmarshal(raw, &data); err != nil {
		return ""
	}
	return strings.TrimSpace(data.SessionID)
}

type outputFingerprint struct {
	size    int64
	modTime time.Time
}

type outputsSnapshot map[string]outputFingerprint

type autoArtifactTurn struct {
	before     outputsSnapshot
	seq        uint64
	overlapped bool
}

// snapshotOutputs 记录工作区 outputs/ 下会展示给用户的文件指纹：只收普通文件，
// 跳过隐藏文件/目录和符号链接，避免把临时文件或外部链接带进产物列表。
func snapshotOutputs() outputsSnapshot {
	root := paths.OutputsDir()
	snapshot := outputsSnapshot{}
	_ = filepath.WalkDir(root, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			if path == root {
				return nil
			}
			if entry != nil && entry.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		if path == root {
			return nil
		}
		name := entry.Name()
		if strings.HasPrefix(name, ".") {
			if entry.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		if entry.Type()&os.ModeSymlink != 0 || entry.IsDir() || !entry.Type().IsRegular() {
			return nil
		}
		info, statErr := entry.Info()
		if statErr != nil || !info.Mode().IsRegular() {
			return nil
		}
		snapshot[path] = outputFingerprint{size: info.Size(), modTime: info.ModTime()}
		return nil
	})
	return snapshot
}

func changedOutputFiles(before, after outputsSnapshot) []string {
	changed := make([]string, 0)
	for path, fp := range after {
		prev, ok := before[path]
		if !ok || prev.size != fp.size || !prev.modTime.Equal(fp.modTime) {
			changed = append(changed, path)
		}
	}
	sort.Slice(changed, func(i, j int) bool {
		a, b := after[changed[i]], after[changed[j]]
		if a.modTime.Equal(b.modTime) {
			return changed[i] < changed[j]
		}
		return a.modTime.After(b.modTime)
	})
	return changed
}

func filterMentionedOutputFiles(files []string, mentions []string) []string {
	if len(files) == 0 || len(mentions) == 0 {
		return nil
	}
	normalized := make([]string, 0, len(mentions))
	for _, mention := range mentions {
		text := strings.ToLower(strings.ReplaceAll(mention, `\`, "/"))
		if text != "" {
			normalized = append(normalized, text)
		}
	}
	if len(normalized) == 0 {
		return nil
	}
	workspace := paths.WorkspaceDir()
	kept := make([]string, 0, len(files))
	for _, file := range files {
		absNeedle := strings.ToLower(filepath.ToSlash(file))
		relNeedle := ""
		if rel, err := filepath.Rel(workspace, file); err == nil && rel != "." && !strings.HasPrefix(rel, "..") {
			relNeedle = strings.ToLower(filepath.ToSlash(rel))
		}
		for _, mention := range normalized {
			if strings.Contains(mention, absNeedle) || (relNeedle != "" && strings.Contains(mention, relNeedle)) {
				kept = append(kept, file)
				break
			}
		}
	}
	return kept
}

// otherPromptingLocked 判断除 self 之外是否还有聊天 runtime 正在跑一轮；由 h.mu 保护。
func (h *Host) otherPromptingLocked(self *acpRuntime) bool {
	for _, runtime := range h.runtimes {
		if runtime == self || runtime.utility {
			continue
		}
		if runtime.prompting {
			return true
		}
	}
	return false
}

// startAutoArtifactTurn 在 prompt 发出前记下 outputs/ 快照与并发重叠状态。
func (h *Host) startAutoArtifactTurn(runtime *acpRuntime) autoArtifactTurn {
	h.mu.Lock()
	h.promptGen++
	turn := autoArtifactTurn{
		seq:        h.promptGen,
		overlapped: h.otherPromptingLocked(runtime),
	}
	if runtime != nil {
		runtime.turnMentions = nil
	}
	h.mu.Unlock()
	turn.before = snapshotOutputs()
	return turn
}

// collectAutoArtifacts 在一轮正常结束后对比快照，返回本轮新增或修改的产物。
// 如果这一轮期间存在其它并发轮次，只保留能由本轮工具调用线索明确归属的文件。
func (h *Host) collectAutoArtifacts(runtime *acpRuntime, turn autoArtifactTurn) []protocol.AttachmentItem {
	if runtime == nil || runtime.utility {
		return nil
	}
	h.mu.Lock()
	overlapped := turn.overlapped || h.promptGen != turn.seq || h.otherPromptingLocked(runtime)
	mentions := append([]string(nil), runtime.turnMentions...)
	runtime.turnMentions = nil
	h.mu.Unlock()

	changed := changedOutputFiles(turn.before, snapshotOutputs())
	if overlapped {
		changed = filterMentionedOutputFiles(changed, mentions)
	}
	if len(changed) == 0 {
		return nil
	}
	if len(changed) > autoArtifactLimit {
		changed = changed[:autoArtifactLimit]
	}
	items := make([]protocol.AttachmentItem, 0, len(changed))
	for _, path := range changed {
		items = append(items, pick.ClassifyPath(path))
	}
	return items
}

func (h *Host) sendAutoArtifacts(runtime *acpRuntime, items []protocol.AttachmentItem) {
	if runtime == nil || len(items) == 0 {
		return
	}
	sessionID := runtime.client.GetSessionID()
	if sessionID == "" {
		return
	}
	h.send(map[string]any{"type": "artifacts", "items": items, "sessionId": sessionID})
	log.Log(fmt.Sprintf("artifacts auto count=%d session=%s", len(items), sessionID))
}
