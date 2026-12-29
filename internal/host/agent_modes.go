package host

import (
	"encoding/json"
	"strings"
	"time"

	"github.com/parksben/opensider/internal/acp"
	"github.com/parksben/opensider/internal/log"
	"github.com/parksben/opensider/internal/modes"
)

// 会话模式（Agent 自己的 plan / build / ask / autopilot…）在 Host 侧的状态与推送。
//
// 两条纪律：
//  1. **只代理，不发明**。模式集合完全来自该引擎的会话广告（见 internal/modes），
//     发现不到就推空集合，让侧栏不画控件——宁可没有，也不要摆一个点了没反应的假菜单。
//  2. **用户的选择优先于权限档**。pinnedMode 是用户在侧栏显式选过的模式；它一旦存在，
//     权限档就不再覆盖模式（权限档仍然照旧管客户端拦卡）。

func (h *Host) sendAgentModes() {
	h.mu.Lock()
	providerID := h.activeProvider
	p := h.stateForLocked(providerID)
	var target modes.Target
	var has bool
	var pinned string
	if p != nil {
		target, has, pinned = p.agentModes, p.hasAgentModes, p.pinnedMode
	} else {
		target, has, pinned = h.agentModes, h.hasAgentModes, h.pinnedMode
	}
	h.mu.Unlock()
	h.sendAgentModesPayload(providerID, target, has, pinned)
}

func (h *Host) sendAgentModesFor(providerID string) {
	h.mu.Lock()
	p := h.stateForLocked(providerID)
	var target modes.Target
	var has bool
	var pinned string
	if p != nil {
		target, has, pinned = p.agentModes, p.hasAgentModes, p.pinnedMode
	}
	h.mu.Unlock()
	h.sendAgentModesPayload(providerID, target, has, pinned)
}

func (h *Host) sendAgentModesPayload(providerID string, target modes.Target, has bool, pinned string) {
	options := target.Options
	if options == nil {
		options = []modes.Option{}
	}
	msg := map[string]any{
		"type":      "agentModes",
		"source":    string(target.Source),
		"configId":  target.ConfigID,
		"currentId": target.Current,
		"options":   options,
		"pinned":    pinned,
		"available": has && len(options) > 1,
	}
	if providerID != "" {
		msg["providerId"] = providerID
	}
	h.send(msg)
}

// refreshAgentModes 从这个进程重新发现可切换的模式并推给侧栏。
func (h *Host) refreshAgentModes(runtime *acpRuntime) {
	if runtime == nil || runtime.client == nil {
		return
	}
	target, has := runtime.client.SessionModes()
	providerID := runtimeProviderID(runtime, h.activeProvider)
	h.mu.Lock()
	p := h.stateForLocked(providerID)
	if p != nil {
		p.agentModes = target
		p.hasAgentModes = has
		if h.activeProvider == providerID {
			h.agentModes = target
			h.hasAgentModes = has
		}
	} else {
		h.agentModes = target
		h.hasAgentModes = has
	}
	h.mu.Unlock()
	h.sendAgentModesFor(providerID)
}

// setAgentMode 处理用户在侧栏选的模式。只作用于已持有该会话的进程（与 model.set 同一套
// 纪律：不去抢别的空闲进程做 session/load，那会静默换掉别人的会话绑定）。
func (h *Host) setAgentMode(modeID, sessionID, providerID string) error {
	runtime := h.runtimeBySession(sessionID)
	if strings.TrimSpace(providerID) == "" && runtime != nil {
		providerID = runtimeProviderID(runtime, h.activeProvider)
	}
	if strings.TrimSpace(providerID) == "" {
		h.mu.Lock()
		providerID = h.activeProvider
		h.mu.Unlock()
	}
	h.mu.Lock()
	p := h.stateForLocked(providerID)
	if p != nil {
		p.pinnedMode = modeID
		if h.activeProvider == providerID {
			h.pinnedMode = modeID
		}
	}
	h.mu.Unlock()
	if runtime == nil || runtime.client == nil || runtimeProviderID(runtime, providerID) != providerID {
		// 会话还没起来：先记住，下次开会话时 applySessionModes 会补上。
		h.sendAgentModesFor(providerID)
		return nil
	}
	if h.isPrompting(runtime) {
		// The running turn must keep its bound mode; the switch is applied before the next prompt.
		h.sendAgentModesFor(providerID)
		return nil
	}
	runtime.client.SetPinnedMode(modeID)
	if err := runtime.client.SetSessionMode(modeID); err != nil {
		log.Log("agent mode " + modeID + " skipped: " + err.Error())
	}
	h.refreshAgentModes(runtime)
	return nil
}

// adoptPinnedMode 把侧栏记住的选择交给该 Agent 的 ACP 客户端：下次开会话时由
// applySessionModes 应用（发现不到就自动放弃，不会盲发）。
func (h *Host) adoptPinnedMode(modeID, providerID string) {
	h.mu.Lock()
	if strings.TrimSpace(providerID) == "" {
		providerID = h.activeProvider
	}
	p := h.stateForLocked(providerID)
	if p != nil {
		p.pinnedMode = modeID
		if h.activeProvider == providerID {
			h.pinnedMode = modeID
		}
	}
	var runtimes []*acpRuntime
	for _, runtime := range h.runtimes {
		if runtime.client != nil && runtimeProviderID(runtime, providerID) == providerID {
			runtimes = append(runtimes, runtime)
		}
	}
	h.mu.Unlock()
	for _, runtime := range runtimes {
		runtime.client.SetPinnedMode(modeID)
	}
}

// absorbSessionUpdate 处理 Agent 自己发的会话级变化：模型目录、模式集合，以及**Agent
// 自己换模式**（`current_mode_update`，典型是它从 plan 退出到 build）。最后这条以前全
// 仓库没人处理，UI 会一直停在旧值。
func (h *Host) absorbSessionUpdate(update map[string]any, runtime *acpRuntime) {
	switch str(update["sessionUpdate"]) {
	case "tool_call", "tool_call_update":
		h.noteToolCall(runtime, update)
		h.maybeEnsurePermissions(update, runtime)
	case "config_option_update":
		h.absorbConfigUpdate(update, runtime)
		h.refreshAgentModes(runtime)
		h.refreshAgentOptions(runtime)
	case "current_mode_update":
		h.refreshAgentModes(runtime)
	}
}

// openPrepared 在连接成功后就建一个会话，并把它的模式广告推给侧栏。
//
// 为何不等侧栏自己绑：Agent 的模式只出现在 `session/new|load` 的返回里，而侧栏绑会话是
// 它自己的节奏（连接就绪、切会话、发消息都可能触发）。挂在那个节奏上，用户就会看到
// 「连接或切换 Agent 后，模式下拉要等发出第一条消息才出现」。代价只是把同一个会话提前
// 建出来——侧栏随后那次 `session.new` 会直接采用它（见 takePrepared），不会多建一个。
func (h *Host) openPrepared(runtime *acpRuntime) {
	if runtime == nil || runtime.client == nil {
		return
	}
	opened, err := withBinding(h, runtime, runtime.client.CreateSession)
	if err != nil {
		log.Log("prepared session skipped: " + err.Error())
		return
	}
	runtime.prepared = &opened
	h.absorbSessionOptions(opened, runtime)
	h.refreshAgentModes(runtime)
	h.refreshAgentOptions(runtime)
	log.Log("prepared session " + opened.SessionID)
}

// takePrepared 取用连接时预建的会话。
//
// `session.new`（wantID 为空）无条件采用；`session.use` 只在要的就是同一个会话时才采用，
// 要的是别的就丢弃，免得在 CLI 里留下一个没人用的会话；`session.fork` 传的是源会话 id
// （永远不相等），所以必须真的走 fork，不能拿预建会话冒充一次 fork。
func (h *Host) takePrepared(runtime *acpRuntime, wantID string) (acp.SessionOpen, bool) {
	if runtime == nil || runtime.prepared == nil {
		return acp.SessionOpen{}, false
	}
	opened := *runtime.prepared
	if wantID != "" && opened.SessionID != wantID {
		runtime.prepared = nil
		log.Log("dropping prepared session " + opened.SessionID + " in favour of " + wantID)
		return acp.SessionOpen{}, false
	}
	runtime.prepared = nil
	log.Log("adopting prepared session " + opened.SessionID)
	return opened, true
}

// resetAgentModes 换 Agent 时清空：模式集合是每家引擎自己的，不能串。
func (h *Host) resetAgentModes() {
	h.mu.Lock()
	providerID := h.activeProvider
	p := h.stateForLocked(providerID)
	if p != nil {
		p.agentModes = modes.Target{}
		p.hasAgentModes = false
	}
	h.agentModes = modes.Target{}
	h.hasAgentModes = false
	h.mu.Unlock()
}

func (h *Host) resetAgentModesFor(providerID string) {
	h.mu.Lock()
	p := h.stateForLocked(providerID)
	if p != nil {
		p.agentModes = modes.Target{}
		p.hasAgentModes = false
	}
	if h.activeProvider == providerID {
		h.agentModes = modes.Target{}
		h.hasAgentModes = false
	}
	h.mu.Unlock()
}

// noteToolCall 给每个 runtime 留一条「最近碰过什么」的线索，供工作区命令认领使用。
//
// 为什么要它：`browser/commands/<id>.json` 由 Agent 在自己进程里写，工作区是所有会话共用
// 的，文件本身没有任何会话标记。多会话并行时「谁在跑」不足以判断（两个都在跑），只能用
// Agent 自己报上来的工具调用去对：命令 id 通常就出现在 title（文件路径）或 rawInput
// （写文件的内容）里。
func (h *Host) noteToolCall(runtime *acpRuntime, update map[string]any) {
	if runtime == nil || runtime.utility {
		return
	}
	text := strings.ToLower(str(update["title"]) + " " + str(update["kind"]))
	if flat := flattenToolInput(update["rawInput"]); flat != "" {
		text += " " + strings.ToLower(flat)
	}
	if raw, err := json.Marshal(update["rawInput"]); err == nil {
		text += " " + strings.ToLower(string(raw))
	}
	if strings.TrimSpace(text) == "" {
		return
	}
	if len(text) > 8000 {
		text = text[:8000]
	}
	now := time.Now()
	h.mu.Lock()
	defer h.mu.Unlock()
	runtime.toolTrail = append(runtime.toolTrail, toolTrailEntry{text: text, at: now})
	if len(runtime.toolTrail) > toolTrailMax {
		runtime.toolTrail = runtime.toolTrail[len(runtime.toolTrail)-toolTrailMax:]
	}
	kept := runtime.toolTrail[:0]
	for _, entry := range runtime.toolTrail {
		if now.Sub(entry.at) <= toolTrailTTL {
			kept = append(kept, entry)
		}
	}
	runtime.toolTrail = kept
	if runtime.prompting {
		runtime.turnMentions = append(runtime.turnMentions, text)
		if len(runtime.turnMentions) > turnMentionsLimit {
			runtime.turnMentions = runtime.turnMentions[len(runtime.turnMentions)-turnMentionsLimit:]
		}
	}
}

// flattenToolInput 把 rawInput 里的字符串值拼成可搜索文本。JSON 序列化会把 Windows
// 路径里的反斜杠变成双反斜杠，直接拿它匹配文件路径会漏；扁平化后的原文更可靠。
func flattenToolInput(v any) string {
	var b strings.Builder
	var walk func(any)
	walk = func(value any) {
		switch item := value.(type) {
		case string:
			b.WriteString(item)
			b.WriteByte(' ')
		case []any:
			for _, child := range item {
				walk(child)
			}
		case map[string]any:
			for _, child := range item {
				walk(child)
			}
		}
	}
	walk(v)
	return strings.TrimSpace(b.String())
}

// runtimeMentioning 在最近 toolTrailTTL 内的工具调用线索里找 mentions 里的任意一个词，
// 返回命中它的 runtime 与会话 id（同一个 runtime 只算一次，取它最近的一条）。
func (h *Host) runtimeMentioning(needles []string, ttl time.Duration) (string, bool) {
	now := time.Now()
	h.mu.Lock()
	defer h.mu.Unlock()
	bestSID := ""
	bestAt := time.Time{}
	for _, runtime := range h.runtimes {
		if runtime.utility || runtime.client == nil {
			continue
		}
		sid := runtime.client.GetSessionID()
		if sid == "" {
			continue
		}
		for i := len(runtime.toolTrail) - 1; i >= 0; i-- {
			entry := runtime.toolTrail[i]
			if now.Sub(entry.at) > ttl {
				continue
			}
			hit := false
			for _, needle := range needles {
				if needle != "" && strings.Contains(entry.text, needle) {
					hit = true
					break
				}
			}
			if !hit {
				continue
			}
			if entry.at.After(bestAt) {
				bestAt, bestSID = entry.at, sid
			}
			break
		}
	}
	return bestSID, bestSID != ""
}
