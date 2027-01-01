package host

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/parksben/opensider/internal/acp"
	"github.com/parksben/opensider/internal/connectors"
	"github.com/parksben/opensider/internal/detect"
	"github.com/parksben/opensider/internal/log"
	"github.com/parksben/opensider/internal/models"
	"github.com/parksben/opensider/internal/modes"
	"github.com/parksben/opensider/internal/native"
	"github.com/parksben/opensider/internal/paths"
	"github.com/parksben/opensider/internal/peer"
	"github.com/parksben/opensider/internal/pick"
	"github.com/parksben/opensider/internal/preview"
	"github.com/parksben/opensider/internal/protocol"
	"github.com/parksben/opensider/internal/release"
	"github.com/parksben/opensider/internal/reveal"
	"github.com/parksben/opensider/internal/sessioncfg"
	"github.com/parksben/opensider/internal/sessionctl"
	"github.com/parksben/opensider/internal/skills"
	"github.com/parksben/opensider/internal/sysperm"
	"github.com/parksben/opensider/internal/uistate"
	"github.com/parksben/opensider/internal/version"
	"github.com/parksben/opensider/internal/watch"
	"github.com/parksben/opensider/internal/workspace"
)

type acpRuntime struct {
	providerID string
	client     *acp.Client
	prompting  bool
	binding    bool
	// steer 表示这个 Agent 能把消息注入当前正在跑的 turn（目前是 Hermes 的
	// `/steer`）。只有 profile 明确声明时才为 true，不能对所有 ACP Agent 试。
	steer bool
	// steerMu 串行化同一会话的多次 steering；它不参与原 turn 的 turnDone。
	steerMu sync.Mutex

	// utility 标记这是「划词工具条」的隐藏通道（翻译 / 搜索）：不进侧栏、不参与聊天侧的
	// 进程复用、也不 anchor 标签页（见 host/selection.go）。selection 是它当前正在跑的那
	// 次请求（这条通道单飞，为空表示没有在跑）。
	utility   bool
	selection *selectionRun

	// prepared 是**连接时预建**的会话（见 openPrepared）。Agent 自己的模式只在会话
	// 建立时才被广告，挂在侧栏那次绑定上会让模式下拉迟到（用户报过：连接/切 Agent
	// 后要发第一条消息才出现）；侧栏随后的 session.new 会直接采用它，不重复建。
	prepared *acp.SessionOpen

	// turnDone 在那一轮 prompt 返回时被关闭（每开始一轮换一个新的）。
	// 「立即发送」靠它知道旧一轮真的收尾了，而不是去等侧栏永远可能等不到的 turn.end。
	turnDone chan struct{}
	// interrupted 标记「这一轮是被立即发送顶掉的」，turn.end 要带上去让侧栏区分处理。
	interrupted bool

	// toolTrail 是这个进程最近几次工具调用的可搜索文本（title + rawInput），用来把工作区
	// 命令认领到写它的那个会话（见 artifacts.go commandSessionID）。由 h.mu 保护。
	toolTrail []toolTrailEntry
	// turnMentions 是当前这一轮工具调用文本，用来在多会话并发时归属自动收集的产物；
	// 每轮 prompt 开始时清空，结束时取走。由 h.mu 保护。
	turnMentions []string
	// turnTail 记录当前轮最后一次工具调用之后的正文，用于 UI 来源消息回推飞书。
	turnMu    sync.Mutex
	turnTail  strings.Builder
	turnTools map[string]bool
}

// toolTrailEntry 是一次工具调用留下的线索：命令文件是 Agent 在自己进程里写出来的，
// 而工作区是所有会话共用的，只能靠「谁最近在工具调用里提到过这个 id」认领。
type toolTrailEntry struct {
	text string
	at   time.Time
}

const (
	toolTrailMax      = 24
	toolTrailTTL      = 5 * time.Minute
	commandIDTrailTTL = 3 * time.Minute
)

// interruptWait 是「立即发送」等旧一轮收尾的上限：等不到也照样往下走，
// 否则一个不响应 session/cancel 的 Agent 会把新消息永远卡住。
const interruptWait = 15 * time.Second

var errConnectCancelled = errors.New("connect cancelled")

type Host struct {
	io                 *native.IO
	mu                 sync.Mutex
	providers          map[string]*providerState
	activeProvider     string
	sessionConfigStore *sessionConfigStore
	bindMu             sync.Mutex
	runtimes           []*acpRuntime

	// permTried records recently triggered capability onboarding to avoid reopening
	// the helper on every streamed tool update. Protected by h.mu.
	permTried      map[sysperm.Capability]time.Time
	rpcClients     map[int]*acp.Client
	catalog        models.Catalog
	pendingModelID string
	// agentModes / hasAgentModes 是当前会话可切换的模式（Agent 自己的 plan / build…）；
	// pinnedMode 是用户在侧栏显式选过的那个（空串=没选，权限档可以说话）。
	agentModes    modes.Target
	hasAgentModes bool
	pinnedMode    string
	// selection 是正在跑的划词请求（翻译 / 搜索），见 host/selection.go。
	selection *selectionRun
	// agentOptions 是本会话广告的其它配置项（推理档位、模型开关…），pinnedOptions 是
	// 用户选过的值（modelId → configId → value，空 modelId 为通配/旧版层）。
	// agentModelID 是当前配置项所属的模型，随 agentOptions 一起推给侧栏，侧栏按它记值。
	agentOptions  []sessioncfg.Option
	pinnedOptions map[string]map[string]string
	agentModelID  string
	// modelOptions caches pushable option definitions per model for the currently
	// connected agent; virtual sessions use it when no runtime holds their model.
	modelOptions       map[string][]sessioncfg.Option
	optionsProbeMu     sync.Mutex
	optionsProbeActive bool
	optionsProbeNext   string
	currentAgent       *detect.ResolvedAgent
	previousAgent      *detect.ResolvedAgent
	connectingClient   *acp.Client
	connectSeq         int
	currentPolicy      protocol.AgentPolicy
	lastAgents         []protocol.AgentInfo
	lastAgentsAt       time.Time
	agentScanMu        sync.Mutex
	hostState          string
	pageCommandTimers  map[string]*time.Timer
	pageCommandSettled map[string]bool
	// promptGen 每开始一轮 prompt 递增，用于判断一轮进行期间是否有其它并发轮次。由 h.mu 保护。
	promptGen uint64
	// stateUpload 是扩展正在分片上传的镜像状态（超过 Native Messaging 单帧上限时走
	// 分片，见 uistate_wire.go）；单帧形态不经过它。由 h.mu 保护。
	stateUpload *uiStateUpload
	// skills / skillsAt 是本机全局已装 skill 的缓存（见 internal/skills）。这份列表与
	// 连的是哪个 Agent 无关，所以不随会话变化清空，只按 skillCacheTTL 过期重扫。
	skills   []skills.Skill
	skillsAt time.Time
	// forms 是等用户填写的表单（requestUserInput），requestID → 待收尾项。由 h.mu 保护。
	forms map[string]*pendingForm

	connectorStore            *connectors.Store
	connectorMu               sync.Mutex
	connectorCtx              context.Context
	connectorCancel           context.CancelFunc
	connectorDaemon           *connectors.IPCClient
	connectorDaemonChecked    *connectors.IPCClient
	connectorDaemonStatus     map[string]any
	connectorOnboarding       map[string]any
	connectorOnboardingCancel context.CancelFunc
	connectorClientConfig     map[string]string
	connectorMainOptions      map[string]string

	sessionCmdMu sync.Mutex
	sessionCmds  map[string]chan sessionctl.Result
}

func Run() {
	log.Log("go host starting")
	workspace.Ensure()
	h := &Host{
		providers:          map[string]*providerState{},
		rpcClients:         map[int]*acp.Client{},
		hostState:          "starting",
		catalog:            models.Catalog{ModelConfigID: "model"},
		pageCommandTimers:  map[string]*time.Timer{},
		pageCommandSettled: map[string]bool{},
		modelOptions:       map[string][]sessioncfg.Option{},
	}
	h.io = native.New(func(msg map[string]any) {
		go h.handleExt(msg)
	})
	h.initConnectorRuntime()
	h.main()
	<-h.io.Done
	h.mu.Lock()
	runtimes := append([]*acpRuntime{}, h.runtimes...)
	h.mu.Unlock()
	for _, runtime := range runtimes {
		runtime.client.Stop()
	}
}

func (h *Host) main() {
	h.setHostState("starting", "")
	go h.scanAndIdle()
	go h.checkRelease(false, true, false, "")
	go h.pollRelease()
	go h.initAutomation()
	if err := watch.WatchCommands(func(command protocol.BrowserCommand) {
		h.handleWorkspaceCommand(command)
	}); err != nil {
		log.Log("watch commands: " + err.Error())
	}
	h.startSessionCommands()
}

func (h *Host) scanAndIdle() {
	if err := h.scanAgents(); err != nil {
		log.Log("detect failed: " + err.Error())
		h.setHostState("error", err.Error())
		return
	}
	h.setHostState("idle", "")
	h.logIdleAgents()
	go h.scanRegistry()
}

func (h *Host) scanRegistry() {
	changed, err := detect.RefreshCatalog(false)
	if err != nil {
		log.Log("acp catalog refresh skipped: " + err.Error())
		return
	}
	if !changed {
		return
	}
	if err := h.scanAgents(); err != nil {
		log.Log("acp catalog rescan failed: " + err.Error())
	}
}

func (h *Host) logIdleAgents() {
	h.mu.Lock()
	ids := make([]string, 0, len(h.lastAgents))
	for _, item := range h.lastAgents {
		if item.Installed && !item.Disabled {
			ids = append(ids, item.ID)
		}
	}
	h.mu.Unlock()
	joined := strings.Join(ids, ",")
	if joined == "" {
		joined = "none"
	}
	log.Log("idle agents=" + joined)
}

func resolvedFromInfos(infos []protocol.AgentInfo) []detect.ResolvedAgent {
	out := make([]detect.ResolvedAgent, 0, len(infos))
	for _, item := range infos {
		if hit := detect.CachedResolved(item.ID); hit != nil {
			out = append(out, *hit)
		}
	}
	return out
}

func (h *Host) send(msg any) {
	if h.io == nil {
		return
	}
	h.io.Send(msg)
}

func (h *Host) previewImage(requestID, path string) {
	mime, data, err := preview.Read(path)
	if err != nil {
		log.Log("fs.preview: " + err.Error())
		h.send(map[string]any{"type": "fs.previewed", "requestId": requestID, "error": err.Error()})
		return
	}
	chunks := preview.EncodeChunks(data)
	if len(chunks) == 0 {
		h.send(map[string]any{"type": "fs.previewed", "requestId": requestID, "error": preview.ErrEmptyFile.Error()})
		return
	}
	log.Log(fmt.Sprintf("fs.preview chunks=%d bytes=%d mime=%s", len(chunks), len(data), mime))
	for i, chunk := range chunks {
		h.send(map[string]any{
			"type":      "fs.previewed",
			"requestId": requestID,
			"mime":      mime,
			"size":      len(data),
			"index":     i,
			"total":     len(chunks),
			"data":      chunk,
		})
	}
}

func (h *Host) readFile(requestID, path string) {
	mime, data, err := preview.ReadFile(path)
	if err != nil {
		log.Log("fs.read: " + err.Error())
		h.send(map[string]any{"type": "fs.read", "requestId": requestID, "error": err.Error()})
		return
	}
	chunks := preview.EncodeChunks(data)
	if len(chunks) == 0 {
		h.send(map[string]any{"type": "fs.read", "requestId": requestID, "error": preview.ErrEmptyFile.Error()})
		return
	}
	log.Log(fmt.Sprintf("fs.read chunks=%d bytes=%d mime=%s", len(chunks), len(data), mime))
	for i, chunk := range chunks {
		h.send(map[string]any{
			"type":      "fs.read",
			"requestId": requestID,
			"mime":      mime,
			"size":      len(data),
			"index":     i,
			"total":     len(chunks),
			"data":      chunk,
		})
	}
}

func (h *Host) sendModels() {
	h.mu.Lock()
	providerID := h.activeProvider
	if providerID == "" && h.currentAgent != nil {
		providerID = strings.TrimSpace(h.currentAgent.Profile.ID)
	}
	models := h.catalog.Models
	current := h.catalog.CurrentID
	h.mu.Unlock()
	h.sendModelsPayload(providerID, models, current)
	h.persistAutomationSelection()
}

func (h *Host) sendModelsFor(providerID string) {
	h.mu.Lock()
	p := h.stateForLocked(providerID)
	var models []protocol.AgentModel
	current := ""
	if p != nil {
		models = p.catalog.Models
		current = p.catalog.CurrentID
		if providerID == h.activeProvider {
			h.catalog = p.catalog
			h.currentAgent = p.agent
		}
	}
	h.mu.Unlock()
	h.sendModelsPayload(providerID, models, current)
}

func (h *Host) sendModelsPayload(providerID string, models []protocol.AgentModel, current string) {
	if models == nil {
		models = []protocol.AgentModel{}
	}
	msg := map[string]any{"type": "models", "models": models, "currentId": current}
	if providerID != "" {
		msg["providerId"] = providerID
	}
	h.send(msg)
}

func (h *Host) setHostState(state, errText string) {
	h.mu.Lock()
	h.hostState = state
	h.mu.Unlock()
	msg := map[string]any{"type": "status", "state": state, "uiStatePatch": true}
	h.mu.Lock()
	if h.activeProvider != "" {
		msg["providerId"] = h.activeProvider
	}
	h.mu.Unlock()
	if errText != "" {
		msg["error"] = errText
	}
	h.send(msg)
}

func (h *Host) sendAgents() {
	h.mu.Lock()
	agents := append([]protocol.AgentInfo{}, h.lastAgents...)
	var selected string
	if p := h.stateForLocked(h.activeProvider); p != nil && p.agent != nil {
		selected = p.agent.Profile.ID
	} else if h.currentAgent != nil {
		selected = h.currentAgent.Profile.ID
	}
	h.mu.Unlock()
	agents = decorateAgentInfos(agents)
	if agents == nil {
		agents = []protocol.AgentInfo{}
	}
	msg := map[string]any{"type": "agents", "agents": agents}
	if selected != "" {
		msg["selectedId"] = selected
	}
	h.send(msg)
}

func (h *Host) sendProgress(index, total int, phase, label string) {
	h.send(map[string]any{
		"type":     "agent.progress",
		"progress": protocol.AgentProgress{Phase: phase, Index: index, Total: total, Label: label},
	})
}

func (h *Host) sendHello() {
	h.mu.Lock()
	agentPath := ""
	var providerID string
	if h.currentAgent != nil {
		agentPath = h.currentAgent.Command
		providerID = h.currentAgent.Profile.ID
	}
	h.mu.Unlock()
	msg := map[string]any{
		"type":         "hello",
		"workspace":    paths.WorkspaceDir(),
		"agentPath":    agentPath,
		"version":      version.Display(),
		"uiStatePatch": true,
	}
	if providerID != "" {
		msg["providerId"] = providerID
	}
	if state, ok := uistate.LoadMap(); ok {
		var recoveries []any
		if sessions, ok := state["sessions"].([]any); ok {
			for _, raw := range sessions {
				if session, ok := raw.(map[string]any); ok && session["recoveryPending"] == true {
					meta := map[string]any{}
					for _, key := range []string{"id", "title", "titleManual", "createdAt", "updatedAt", "pinnedAt", "recoveryPending", "acpSessionId", "acpByProvider"} {
						meta[key] = session[key]
					}
					meta["messages"] = []any{}
					meta["todos"] = []any{}
					meta["archivedAt"] = session["updatedAt"]
					recoveries = append(recoveries, meta)
				}
			}
		}
		msg["recoveries"] = recoveries
	}
	h.send(msg)
	h.sendUIState()
}

// checkRelease 查 GitHub 上最新 Release 的 tag。
//
// announce 为真时，侧栏在发现新版本后按 1 小时弹窗节流决定是否打开更新弹窗。
// reportFailure 只给手动「检查更新」：失败要让按钮亮「检查失败」。自动检查失败
// 什么都不发，界面保持原样。requestID 原样回传，供面板区分手动检查、设置页检查与广播。
func (h *Host) checkRelease(force bool, announce bool, reportFailure bool, requestID string) {
	if !force {
		if info, ok := release.Cached(); ok {
			h.sendRelease(info, false, announce, requestID)
			return
		}
	}
	info, err := release.Latest(6 * time.Second)
	if err != nil {
		log.Log("release check failed: " + err.Error())
		if !reportFailure {
			return
		}
		if cached, ok := release.CachedAny(); ok {
			h.sendRelease(cached, true, false, requestID)
		}
		return
	}
	log.Log("release latest=" + info.Tag)
	h.sendRelease(info, false, announce, requestID)
}

// pollRelease 每半小时强制查一次；拿到新结果时带 announce 下发，面板按 1 小时节流弹窗。
func (h *Host) pollRelease() {
	ticker := time.NewTicker(30 * time.Minute)
	defer ticker.Stop()
	for range ticker.C {
		h.checkRelease(true, true, false, "")
	}
}

func (h *Host) sendRelease(info release.Info, stale bool, announce bool, requestID string) {
	msg := map[string]any{
		"type":      "release",
		"version":   version.Display(),
		"latest":    info.Tag,
		"checkedAt": info.CheckedAt,
	}
	if stale {
		msg["stale"] = true
	}
	if announce {
		msg["announce"] = true
	}
	if requestID != "" {
		msg["requestId"] = requestID
	}
	h.send(msg)
}

func (h *Host) sendUIState() {
	state, ok := uistate.LoadMap()
	if !ok {
		h.send(map[string]any{"type": "ui.state", "state": nil})
		return
	}
	var recovered []any
	if sessions, ok := state["sessions"].([]any); ok {
		for _, raw := range sessions {
			if session, ok := raw.(map[string]any); ok && session["recoveryPending"] == true {
				recovered = append(recovered, session)
			}
		}
	}
	if len(recovered) > 0 {
		for _, message := range uiStateMessages(map[string]any{"version": 1, "recoveryOnly": true, "sessions": recovered}) {
			h.send(message)
		}
	}
	messages := uiStateMessages(state)
	if len(messages) > 1 {
		log.Log(fmt.Sprintf("ui.state chunked transfer chunks=%d", len(messages)))
	}
	for _, msg := range messages {
		h.send(msg)
	}
}

const agentScanTTL = 2 * time.Second

func (h *Host) scanAgents() error {
	h.agentScanMu.Lock()
	defer h.agentScanMu.Unlock()
	return h.scanAgentsLocked()
}

func (h *Host) scanAgentsIfStale() error {
	h.agentScanMu.Lock()
	defer h.agentScanMu.Unlock()
	h.mu.Lock()
	n := len(h.lastAgents)
	checkedAt := h.lastAgentsAt
	h.mu.Unlock()
	if n > 0 && time.Since(checkedAt) <= agentScanTTL {
		h.sendAgents()
		return nil
	}
	return h.scanAgentsLocked()
}

func (h *Host) scanAgentsLocked() error {
	infos, resolved := detect.DetectCatalogAgents()
	missing := make([]string, 0)
	for _, item := range infos {
		if !item.Installed {
			missing = append(missing, item.ID)
		}
	}
	detect.ForgetResolved(missing)
	h.mu.Lock()
	h.lastAgents = infos
	h.lastAgentsAt = time.Now()
	h.mu.Unlock()
	for _, item := range resolved {
		detect.RememberResolved(item)
	}
	h.sendAgents()
	return nil
}

func (h *Host) refreshAgentsAfterConnectFailure() {
	if err := h.scanAgents(); err != nil {
		log.Log("agent rescan after connect failure: " + err.Error())
		h.sendAgents()
	}
}

func stopRuntimeList(runtimes []*acpRuntime) {
	for _, runtime := range runtimes {
		func() {
			defer func() { _ = recover() }()
			runtime.client.Stop()
		}()
	}
}

func (h *Host) beginConnectFor(providerID string) int {
	h.mu.Lock()
	if strings.TrimSpace(providerID) != "" {
		h.loadActiveLocked(providerID)
	}
	p := h.stateForLocked(providerID)
	p.connectSeq++
	h.connectSeq = p.connectSeq
	seq := p.connectSeq
	if h.hostState == "ready" && p.agent != nil {
		snapshot := *p.agent
		p.previousAgent = &snapshot
	} else if h.hostState != "connecting" {
		p.previousAgent = nil
	}
	h.previousAgent = p.previousAgent
	h.hostState = "connecting"
	stale := p.connectingClient
	p.connectingClient = nil
	h.connectingClient = nil
	h.mu.Unlock()
	h.cancelSelection("")
	if stale != nil {
		stale.Stop()
	}
	return seq
}

func (h *Host) connectInvalid(providerID string, seq int) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	p := h.stateForLocked(providerID)
	if p == nil {
		return seq != h.connectSeq
	}
	return seq != p.connectSeq
}

func (h *Host) abortConnect(seq int, runtime *acpRuntime, err error) error {
	if runtime != nil && runtime.client != nil {
		runtime.client.Stop()
	}
	h.mu.Lock()
	p := h.stateForLocked(runtimeProviderID(runtime, h.activeProvider))
	if runtime != nil && p != nil && p.connectingClient == runtime.client {
		p.connectingClient = nil
	}
	if runtime != nil && h.connectingClient == runtime.client {
		h.connectingClient = nil
	}
	cancelled := false
	if p != nil {
		cancelled = seq != p.connectSeq
	} else {
		cancelled = seq != h.connectSeq
	}
	h.mu.Unlock()
	if cancelled || errors.Is(err, errConnectCancelled) {
		return errConnectCancelled
	}
	return err
}

func (h *Host) cancelConnect() error {
	h.mu.Lock()
	if h.hostState != "connecting" {
		h.mu.Unlock()
		return nil
	}
	p := h.stateForLocked(h.activeProvider)
	if p == nil {
		h.hostState = "idle"
		h.mu.Unlock()
		return nil
	}
	p.connectSeq++
	h.connectSeq = p.connectSeq
	client := p.connectingClient
	p.connectingClient = nil
	h.connectingClient = nil
	prev := p.previousAgent
	p.previousAgent = nil
	prevProvider := ""
	if prev != nil {
		prevProvider = strings.TrimSpace(prev.Profile.ID)
	}
	hasRuntime := false
	for _, runtime := range h.runtimes {
		if !runtime.utility {
			hasRuntime = true
			break
		}
	}
	if prevProvider != "" {
		if _, ok := h.providers[prevProvider]; ok {
			h.loadActiveLocked(prevProvider)
		}
	}
	h.mu.Unlock()

	if client != nil {
		client.Stop()
	}
	if hasRuntime {
		h.sendHello()
		h.sendModels()
		h.sendAgents()
		h.sendAgentModes()
		h.sendAgentOptions()
		h.setHostState("ready", "")
		log.Log("connect cancelled; restored previous agent")
		return nil
	}
	h.setHostState("idle", "")
	log.Log("connect cancelled; idle")
	return nil
}

func (h *Host) connectAgent(providerID string, policy protocol.AgentPolicy) error {
	providerID = strings.TrimSpace(providerID)
	if providerID == "" {
		h.mu.Lock()
		providerID = h.activeProvider
		h.mu.Unlock()
	}
	if providerID == "" {
		return errors.New("provider id is required")
	}
	h.mu.Lock()
	h.loadActiveLocked(providerID)
	p := h.stateForLocked(providerID)
	p.policy = policy
	h.currentPolicy = policy
	// Already initialized for this provider: reactivate it without disturbing other
	// providers' runtimes (a running session on another Agent must never be killed).
	existingRuntime := false
	for _, runtime := range h.runtimes {
		if !runtime.utility && runtimeProviderID(runtime, providerID) == providerID {
			existingRuntime = true
			break
		}
	}
	if existingRuntime && p.agent != nil {
		h.hostState = "ready"
		h.mu.Unlock()
		h.sendHello()
		h.sendModels()
		h.sendAgents()
		h.sendAgentModes()
		h.sendAgentOptions()
		h.setHostState("ready", "")
		h.requestModelsRefresh(providerID, false)
		return nil
	}
	h.mu.Unlock()

	seq := h.beginConnectFor(providerID)
	h.setHostState("connecting", "")
	h.sendProgress(1, 6, "resolve", "Resolving CLI")
	resolved := detect.CachedResolved(providerID)
	if resolved == nil {
		resolved = detect.ResolveProfile(providerID)
	}
	if resolved == nil {
		h.refreshAgentsAfterConnectFailure()
		return fmt.Errorf("Could not find an ACP CLI for %s.", providerID)
	}
	if h.connectInvalid(providerID, seq) {
		return errConnectCancelled
	}
	h.mu.Lock()
	p = h.stateForLocked(providerID)
	p.agent = resolved
	p.catalog = models.Catalog{ModelConfigID: "model"}
	p.pendingModelID = ""
	p.agentModes = modes.Target{}
	p.hasAgentModes = false
	p.agentOptions = nil
	p.agentModelID = ""
	p.modelOptions = map[string][]sessioncfg.Option{}
	p.optionsProbeActive = false
	p.optionsProbeNext = ""
	p.modelsRefreshedAt = time.Time{}
	p.modelsRefreshActive = false
	p.modelsRefreshQueued = false
	if h.activeProvider == providerID {
		h.currentAgent = resolved
		h.catalog = p.catalog
		h.pendingModelID = ""
		h.agentModes = p.agentModes
		h.hasAgentModes = false
		h.agentOptions = nil
		h.agentModelID = ""
		h.modelOptions = p.modelOptions
	}
	h.mu.Unlock()
	detect.RememberResolved(*resolved)

	h.sendProgress(2, 6, "spawn", "Starting process")
	runtime := &acpRuntime{providerID: providerID}
	if err := h.attachClient(runtime); err != nil {
		h.refreshAgentsAfterConnectFailure()
		return h.abortConnect(seq, runtime, err)
	}
	if err := runtime.client.Start(); err != nil {
		h.refreshAgentsAfterConnectFailure()
		return h.abortConnect(seq, runtime, err)
	}
	if h.connectInvalid(providerID, seq) {
		return h.abortConnect(seq, runtime, errConnectCancelled)
	}
	h.mu.Lock()
	p = h.stateForLocked(providerID)
	p.connectingClient = runtime.client
	if h.activeProvider == providerID {
		h.connectingClient = runtime.client
	}
	h.mu.Unlock()

	h.sendProgress(3, 6, "handshake", "ACP handshake")
	h.sendProgress(4, 6, "auth", "Signing in")
	if err := runtime.client.Initialize(); err != nil {
		h.refreshAgentsAfterConnectFailure()
		return h.abortConnect(seq, runtime, err)
	}
	h.mu.Lock()
	p = h.stateForLocked(providerID)
	if seq != p.connectSeq {
		h.mu.Unlock()
		return h.abortConnect(seq, runtime, errConnectCancelled)
	}
	h.runtimes = append(h.runtimes, runtime)
	p.connectingClient = nil
	p.previousAgent = nil
	if h.activeProvider == providerID {
		h.connectingClient = nil
		h.previousAgent = nil
	}
	count := len(h.runtimes)
	h.mu.Unlock()
	log.Log(fmt.Sprintf("acp runtime ready provider=%s count=%d", resolved.Profile.ID, count))

	h.sendProgress(5, 6, "session", "Ready for sessions")
	_ = h.enqueueSessionOp(func() error {
		h.openPrepared(runtime)
		return nil
	})
	h.sendProgress(6, 6, "models", "Loading models")
	h.refreshModelsFor(providerID)
	h.applyFallbackModelsFor(providerID)
	h.sendModelsFor(providerID)
	h.mu.Lock()
	active := h.activeProvider == providerID
	h.mu.Unlock()
	if active {
		h.sendAgents()
		h.sendHello()
		h.setHostState("ready", "")
	}
	return nil
}

func (h *Host) refreshModels() {
	h.mu.Lock()
	providerID := h.activeProvider
	h.mu.Unlock()
	h.refreshModelsFor(providerID)
}

func (h *Host) refreshModelsFor(providerID string) {
	h.mu.Lock()
	p := h.stateForLocked(providerID)
	var agent *detect.ResolvedAgent
	if p != nil {
		agent = p.agent
	}
	h.mu.Unlock()
	if agent == nil || agent.Profile.ListModels == "" {
		return
	}
	catalog := models.ListCLIModels(agent.Command, agent.Profile.ListModels)
	if len(catalog.Models) == 0 {
		return
	}
	h.mu.Lock()
	p = h.stateForLocked(providerID)
	if p != nil {
		p.catalog = models.ReconcileCatalog(p.catalog, catalog)
		p.modelsRefreshedAt = time.Now()
		if h.activeProvider == providerID {
			h.catalog = p.catalog
		}
	}
	h.mu.Unlock()
}

func (h *Host) absorbConfigUpdate(update map[string]any, runtime *acpRuntime) {
	overlay := models.CatalogFromConfigOptions(sessioncfg.Parse(update["configOptions"]))
	sessionModels := models.CatalogFromSessionModels(update["models"])
	h.mu.Lock()
	providerID := runtimeProviderID(runtime, h.activeProvider)
	p := h.stateForLocked(providerID)
	if p != nil {
		p.catalog = models.MergeCatalog(p.catalog, overlay)
		p.catalog = models.MergeCatalog(p.catalog, sessionModels)
		if len(overlay.Models) > 0 || len(sessionModels.Models) > 0 {
			p.modelsRefreshedAt = time.Now()
		}
		if h.activeProvider == providerID {
			h.catalog = p.catalog
		}
	}
	h.mu.Unlock()
	h.sendModelsFor(providerID)
}

func (h *Host) absorbSessionOptions(opened acp.SessionOpen, runtime *acpRuntime) {
	overlay := models.CatalogFromConfigOptions(sessioncfg.Parse(opened.ConfigOptions))
	sessionModels := models.CatalogFromSessionModels(opened.Models)
	providerID := runtimeProviderID(runtime, h.activeProvider)
	h.mu.Lock()
	p := h.stateForLocked(providerID)
	if p != nil {
		p.catalog = models.MergeCatalog(p.catalog, overlay)
		p.catalog = models.MergeCatalog(p.catalog, sessionModels)
		if len(overlay.Models) > 0 || len(sessionModels.Models) > 0 {
			p.modelsRefreshedAt = time.Now()
		}
		if h.activeProvider == providerID {
			h.catalog = p.catalog
		}
	}
	h.mu.Unlock()
	h.applyFallbackModelsFor(providerID)
	h.mu.Lock()
	p = h.stateForLocked(providerID)
	n, current := 0, ""
	if p != nil {
		n = len(p.catalog.Models)
		current = p.catalog.CurrentID
	}
	h.mu.Unlock()
	if n > 0 {
		log.Log(fmt.Sprintf("models %d current=%s", n, current))
	} else {
		opts := sessioncfg.Parse(opened.ConfigOptions)
		var ids []string
		for _, option := range opts {
			if option.ID != "" {
				ids = append(ids, option.ID)
			}
		}
		joined := strings.Join(ids, ",")
		if joined == "" {
			joined = "none"
		}
		log.Log("models empty options=" + joined)
	}
}

func (h *Host) applyFallbackModels() {
	h.mu.Lock()
	providerID := h.activeProvider
	h.mu.Unlock()
	h.applyFallbackModelsFor(providerID)
}

func (h *Host) applyFallbackModelsFor(providerID string) {
	h.mu.Lock()
	p := h.stateForLocked(providerID)
	empty := p != nil && len(p.catalog.Models) == 0
	isCopilot := p != nil && p.agent != nil && p.agent.Profile.ID == "copilot"
	h.mu.Unlock()
	if !empty || !isCopilot {
		return
	}
	h.mu.Lock()
	p = h.stateForLocked(providerID)
	if p != nil {
		p.catalog = models.MergeCatalog(p.catalog, models.CopilotFallbackCatalog())
		if h.activeProvider == providerID {
			h.catalog = p.catalog
		}
	}
	n := 0
	if p != nil {
		n = len(p.catalog.Models)
	}
	h.mu.Unlock()
	log.Log(fmt.Sprintf("models fallback copilot %d", n))
}

func hostErrorText(err error) string {
	text := err.Error()
	if regexp.MustCompile(`EACCES:.*\/\.gemini\b`).MatchString(text) {
		return `Gemini CLI cannot write ~/.gemini (directory is owned by root). Run: sudo chown -R "$(whoami)" ~/.gemini`
	}
	lower := strings.ToLower(text)
	if strings.Contains(lower, "authentication") || (strings.Contains(lower, "api key") && strings.Contains(lower, "invalid")) {
		if strings.Contains(lower, "opencode") || strings.Contains(text, "****") || strings.Contains(lower, "api key") {
			return "OpenCode authentication failed. Run `opencode auth login` in a terminal, then retry."
		}
	}
	return text
}

func (h *Host) enqueueSessionOp(work func() error) error {
	h.bindMu.Lock()
	defer h.bindMu.Unlock()
	return work()
}

// interruptTurn 停下该会话正在跑的那一轮，并等它收尾（上限 interruptWait）。
//
// 「立即发送」靠它保证顺序：先旧一轮结束、再新一轮开始，而不是让侧栏去猜
// turn.end 什么时候来 —— 猜不中，消息就永远发不出去。
func (h *Host) interruptTurn(sessionID string) {
	if sessionID == "" {
		return
	}
	runtime := h.runtimeBySession(sessionID)
	if runtime == nil {
		return
	}
	h.interruptRunning(runtime)
}

// interruptRunning 标记并取消该 runtime 正在跑的那一轮；返回是否真的要求了打断。
// 没在跑就什么都不做：不能把标记挂上去，否则侧栏会把一个普通的 turn.end 当成
// “新一轮已经接上”而不再清 running。
func (h *Host) interruptRunning(runtime *acpRuntime) bool {
	h.mu.Lock()
	prompting := runtime.prompting
	done := runtime.turnDone
	if prompting {
		runtime.interrupted = true
	}
	h.mu.Unlock()
	if !prompting {
		return false
	}
	log.Log("prompt interrupt requested " + runtime.client.GetSessionID())
	runtime.client.Cancel()
	waitTurnDone(done, interruptWait)
	return true
}

// endPrompt 收尾一轮：清 prompting、取出并复位 interrupted、把 turnDone 交出去关闭。
func (h *Host) endPrompt(runtime *acpRuntime) (bool, chan struct{}) {
	// A steer RPC must finish before the turn is marked idle. Otherwise a steer
	// request can race turn.end and be treated as a fresh prompt by the Agent.
	runtime.steerMu.Lock()
	defer runtime.steerMu.Unlock()
	h.mu.Lock()
	defer h.mu.Unlock()
	runtime.prompting = false
	interrupted := runtime.interrupted
	runtime.interrupted = false
	runtime.turnMentions = nil
	done := runtime.turnDone
	runtime.turnDone = nil
	return interrupted, done
}

// waitTurnDone 等这一轮结束（channel 关闭），最多 timeout；返回是否等到了。
func waitTurnDone(done <-chan struct{}, timeout time.Duration) bool {
	if done == nil {
		return false
	}
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	select {
	case <-done:
		return true
	case <-timer.C:
		log.Log("prompt interrupt timed out waiting for the running turn to end")
		return false
	}
}

func (h *Host) attachClient(runtime *acpRuntime) error {
	h.mu.Lock()
	p := h.stateForLocked(runtimeProviderID(runtime, h.activeProvider))
	var agent *detect.ResolvedAgent
	var pinned string
	var pinnedOptions map[string]map[string]string
	if p != nil {
		agent = p.agent
		pinned = p.pinnedMode
		pinnedOptions = p.pinnedOptions
	}
	if agent == nil {
		agent = h.currentAgent
	}
	policy := h.currentPolicy
	if p != nil && p.policy != "" {
		policy = p.policy
	}
	h.mu.Unlock()
	if agent == nil {
		return errors.New("no agent selected")
	}
	client := acp.New(acp.Launch{
		Command: agent.Command,
		Args:    agent.Args,
		Cwd:     paths.WorkspaceDir(),
		Env:     sessionControlEnv(agent.Profile.Env),
		Auth:    agent.Profile.Auth,
		Profile: agent.Profile,
	}, acp.Handlers{
		OnUpdate: func(update map[string]any, sessionID string) {
			// Hermes answers `/steer` with a short agent_message_chunk ack. It is
			// transport feedback, not part of the answer; dropping it keeps the
			// user's transcript clean (the steering message itself is already local).
			if runtime.steer && isSteerAck(update) {
				return
			}
			// 隐藏通道的文本只进这一次划词请求的缓冲，一条都不进侧栏。
			if runtime.utility {
				h.absorbSelectionUpdate(runtime, update)
				return
			}
			binding, prompting := h.runtimePhase(runtime)
			if prompting {
				h.noteTurnTail(runtime, update)
			}
			if binding && !prompting {
				h.absorbSessionUpdate(update, runtime)
				return
			}
			sid := sessionID
			if sid == "" && runtime.client != nil {
				sid = runtime.client.GetSessionID()
			}
			h.absorbSessionUpdate(update, runtime)
			h.send(map[string]any{"type": "update", "update": update, "sessionId": sid})
		},
		OnPermission: func(id int, params map[string]any, sessionID string) {
			// 隐藏通道没有界面：权限卡当场放行（挑不出放行项就不答），绝不推给用户。
			if runtime.utility {
				if optionID := autoAllowOptionID(params); optionID != "" {
					runtime.client.Respond(id, map[string]any{
						"outcome": map[string]any{"outcome": "selected", "optionId": optionID},
					})
				}
				return
			}
			if binding, prompting := h.runtimePhase(runtime); binding && !prompting {
				return
			}
			if h.delegateFeishuInteraction(runtime, id, "permission", params) {
				return
			}
			h.mu.Lock()
			if runtime.client != nil {
				h.rpcClients[id] = runtime.client
			}
			h.mu.Unlock()
			sid := sessionID
			if sid == "" && runtime.client != nil {
				sid = runtime.client.GetSessionID()
			}
			h.send(map[string]any{"type": "permission", "id": id, "params": params, "sessionId": sid})
		},
		OnCursor: func(id *int, method string, params map[string]any, sessionID string) {
			// 隐藏通道同样自答：交互式提问取第一项、计划直接接受（口径同侧栏 unattended）。
			if runtime.utility {
				if id != nil {
					if result, ok := autoCursorResult(method, params); ok {
						runtime.client.Respond(*id, result)
					}
				}
				return
			}
			if binding, prompting := h.runtimePhase(runtime); binding && !prompting {
				return
			}
			if id != nil && (method == "cursor/ask_question" || method == "cursor/create_plan") {
				kind := "ask_question"
				if method == "cursor/create_plan" {
					kind = "plan"
				}
				if h.delegateFeishuInteraction(runtime, *id, kind, params) {
					return
				}
			}
			if id != nil && runtime.client != nil {
				h.mu.Lock()
				h.rpcClients[*id] = runtime.client
				h.mu.Unlock()
			}
			sid := sessionID
			if sid == "" && runtime.client != nil {
				sid = runtime.client.GetSessionID()
			}
			msg := map[string]any{"type": "cursor", "method": method, "params": params, "sessionId": sid}
			if id != nil {
				msg["id"] = *id
			}
			h.send(msg)
		},
	})
	// 隐藏通道固定用放行档（见 host/selection.go）：它没有界面，一张无人应答的权限卡会
	// 把这一轮永远卡住。它也不继承用户选的模式 / 配置项——万一用户选的是 plan，搜索会
	// 交回一份计划而不是结果。
	if runtime.utility {
		policy = utilityPolicy
	}
	if policy != "" {
		client.SetPolicy(policy)
	}
	if !runtime.utility {
		// 用户记住的模式 / 配置项选择要跟着新进程走，否则新会话会回到引擎默认值。
		client.SetPinnedMode(pinned)
		client.SetPinnedOptionsByModel(pinnedOptions)
	}
	runtime.client = client
	h.mu.Lock()
	runtime.steer = agent.Profile.Caps.Steer
	h.mu.Unlock()
	return nil
}

func (h *Host) spawnRuntime(prepareSession bool) (*acpRuntime, error) {
	h.mu.Lock()
	providerID := h.activeProvider
	h.mu.Unlock()
	return h.spawnRuntimeFor(providerID, prepareSession)
}

func (h *Host) spawnRuntimeFor(providerID string, prepareSession bool) (*acpRuntime, error) {
	providerID = strings.TrimSpace(providerID)
	h.mu.Lock()
	if providerID == "" {
		providerID = h.activeProvider
	}
	p := h.stateForLocked(providerID)
	if p != nil && p.agent == nil && providerID != "" {
		if resolved := detect.CachedResolved(providerID); resolved != nil {
			p.agent = resolved
		} else if resolved := detect.ResolveProfile(providerID); resolved != nil {
			p.agent = resolved
			detect.RememberResolved(*resolved)
		}
		if p.agent != nil && h.activeProvider == providerID {
			h.currentAgent = p.agent
		}
	}
	h.mu.Unlock()
	runtime := &acpRuntime{providerID: providerID}
	if err := h.attachClient(runtime); err != nil {
		return nil, err
	}
	if err := runtime.client.Start(); err != nil {
		return nil, err
	}
	if err := runtime.client.Initialize(); err != nil {
		runtime.client.Stop()
		return nil, err
	}
	h.mu.Lock()
	h.runtimes = append(h.runtimes, runtime)
	count := len(h.runtimes)
	h.mu.Unlock()
	log.Log(fmt.Sprintf("acp runtime ready provider=%s count=%d", providerID, count))
	if prepareSession {
		h.openPrepared(runtime)
	}
	return runtime, nil
}

func withBinding[T any](h *Host, runtime *acpRuntime, work func() (T, error)) (T, error) {
	h.mu.Lock()
	runtime.binding = true
	h.mu.Unlock()
	defer func() {
		h.mu.Lock()
		runtime.binding = false
		h.mu.Unlock()
	}()
	return work()
}

func (h *Host) runtimeBySession(sessionID string) *acpRuntime {
	if sessionID == "" {
		return nil
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, runtime := range h.runtimes {
		if runtime.utility {
			continue
		}
		if runtime.client.GetSessionID() == sessionID {
			return runtime
		}
	}
	return nil
}

// isPrompting 在锁内读一轮是否在跑：endPrompt 由 prompt goroutine 在别处调用，
// 裸读 runtime.prompting 会和数据竞争，也可能把刚结束的一轮误判成 still running。
func (h *Host) isPrompting(runtime *acpRuntime) bool {
	if runtime == nil {
		return false
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	return runtime.prompting
}

func (h *Host) runtimePhase(runtime *acpRuntime) (binding, prompting bool) {
	if runtime == nil {
		return false, false
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	return runtime.binding, runtime.prompting
}

func (h *Host) acquireRuntime(preferSessionID string, providerID ...string) (*acpRuntime, error) {
	wantProvider := ""
	if len(providerID) > 0 {
		wantProvider = strings.TrimSpace(providerID[0])
	}
	if wantProvider == "" {
		h.mu.Lock()
		wantProvider = h.activeProvider
		h.mu.Unlock()
	}
	if owned := h.runtimeBySession(preferSessionID); owned != nil && !h.isPrompting(owned) &&
		(wantProvider == "" || runtimeProviderID(owned, wantProvider) == wantProvider) {
		return owned, nil
	}
	h.mu.Lock()
	var idle *acpRuntime
	for _, runtime := range h.runtimes {
		// 隐藏通道不参与聊天的进程复用：它的会话是划词专用的，借去聊天会串上下文。
		if !runtime.prompting && !runtime.utility &&
			(wantProvider == "" || runtimeProviderID(runtime, wantProvider) == wantProvider) {
			idle = runtime
			break
		}
	}
	h.mu.Unlock()
	if idle != nil {
		return idle, nil
	}
	// 按需补的进程不预建会话：调用方接着会 session/load|fork 自己要的那个会话，
	// 预建只会多出一个没人用的 ACP 会话。
	return h.spawnRuntimeFor(wantProvider, false)
}

func (h *Host) openAndAnnounce(runtime *acpRuntime, requestID string, wantID string, open func() (acp.SessionOpen, error)) (acp.SessionOpen, error) {
	opened, adopted := h.takePrepared(runtime, wantID)
	var err error
	if !adopted {
		opened, err = withBinding(h, runtime, open)
		if err != nil {
			return acp.SessionOpen{}, err
		}
	}
	workspace.WriteSessionID(opened.SessionID)
	h.absorbSessionOptions(opened, runtime)
	h.applyPendingModel(runtime)
	// 采用预建/重载会话时客户端上可能已有更新的记忆值（例如用户刚选了配置项但还没绑定
	// 这条会话）：在这里补落一次，保证推给侧栏的是真实生效值。
	h.applyPinnedOptions(runtime)
	h.refreshAgentModes(runtime)
	h.refreshAgentOptions(runtime)
	providerID := runtimeProviderID(runtime, h.activeProvider)
	h.mu.Lock()
	p := h.stateForLocked(providerID)
	empty := p == nil || len(p.catalog.Models) == 0
	h.mu.Unlock()
	if empty {
		time.Sleep(1200 * time.Millisecond)
		h.refreshModelsFor(providerID)
		h.applyFallbackModelsFor(providerID)
	}
	h.send(sessionMessage(opened, requestID))
	h.sendModelsFor(providerID)
	return opened, nil
}

// sessionMessage 是 Host → 侧栏的会话回执。requestID 仅在响应侧栏主动请求
// （session.new / session.use / session.fork / prompt）时带上；侧栏只认
// requestId 精确配对的回执，无 requestId 的自发消息不会改动本地绑定。
func sessionMessage(opened acp.SessionOpen, requestID string) map[string]any {
	msg := map[string]any{
		"type":      "session",
		"sessionId": opened.SessionID,
		"replay":    opened.Replay,
		"created":   opened.Created,
		"forked":    opened.Forked,
	}
	if requestID != "" {
		msg["requestId"] = requestID
	}
	return msg
}

func (h *Host) applyPendingModel(runtime *acpRuntime) {
	providerID := runtimeProviderID(runtime, h.activeProvider)
	h.mu.Lock()
	p := h.stateForLocked(providerID)
	pending := ""
	if p != nil {
		pending = p.pendingModelID
	} else {
		pending = h.pendingModelID
	}
	h.mu.Unlock()
	if pending == "" || models.IsUnsetModel(pending) || runtime.client.GetSessionID() == "" || h.isPrompting(runtime) {
		return
	}
	if err := h.applyModel(runtime, pending); err != nil {
		log.Log("apply model skipped: " + err.Error())
	}
}

func (h *Host) applyModel(runtime *acpRuntime, modelID string) error {
	providerID := runtimeProviderID(runtime, h.activeProvider)
	if models.IsUnsetModel(modelID) {
		h.mu.Lock()
		p := h.stateForLocked(providerID)
		if p != nil {
			p.catalog.CurrentID = modelID
			p.pendingModelID = modelID
			if modelID != "" {
				p.agentModelID = modelID
			}
			if h.activeProvider == providerID {
				h.catalog = p.catalog
				h.pendingModelID = modelID
				h.agentModelID = p.agentModelID
			}
		}
		h.mu.Unlock()
		return nil
	}
	h.mu.Lock()
	p := h.stateForLocked(providerID)
	configID := "model"
	if p != nil && p.catalog.ModelConfigID != "" {
		configID = p.catalog.ModelConfigID
	} else if h.catalog.ModelConfigID != "" {
		configID = h.catalog.ModelConfigID
	}
	h.mu.Unlock()
	result, err := runtime.client.SetModel(modelID, configID)
	if err != nil {
		return err
	}
	var options []sessioncfg.Option
	if obj, ok := result.(map[string]any); ok {
		options = sessioncfg.Parse(obj["configOptions"])
	}
	overlay := models.CatalogFromConfigOptions(options)
	overlay.CurrentID = modelID
	h.mu.Lock()
	p = h.stateForLocked(providerID)
	if p != nil {
		p.catalog = models.MergeCatalog(p.catalog, overlay)
		p.catalog.CurrentID = modelID
		p.pendingModelID = modelID
		p.agentModelID = modelID
		if h.activeProvider == providerID {
			h.catalog = p.catalog
			h.pendingModelID = modelID
			h.agentModelID = modelID
		}
	} else {
		h.catalog = models.MergeCatalog(h.catalog, overlay)
		h.agentModelID = modelID
	}
	h.mu.Unlock()
	if runtime.prepared != nil {
		runtime.prepared.ConfigOptions = runtime.client.SessionOptions()
	}
	h.refreshAgentOptions(runtime)
	return nil
}

func (h *Host) replyClient(id int) *acp.Client {
	h.mu.Lock()
	defer h.mu.Unlock()
	if c := h.rpcClients[id]; c != nil {
		return c
	}
	for _, runtime := range h.runtimes {
		// 兜底也别投给隐藏通道：它的客户端不该收到聊天的权限 / cursor 回执。
		if !runtime.utility {
			return runtime.client
		}
	}
	return nil
}

func (h *Host) handleExt(msg map[string]any) {
	typ := str(msg["type"])
	defer func() {
		if rec := recover(); rec != nil {
			log.Log(fmt.Sprintf("handle ext panic: %v", rec))
			h.setHostState("error", fmt.Sprint(rec))
		}
	}()
	if err := h.dispatch(typ, msg); err != nil {
		if errors.Is(err, errConnectCancelled) {
			log.Log("connect cancelled")
			return
		}
		log.Log("handle ext error: " + hostErrorText(err))
		if typ == "prompt" {
			errText := hostErrorText(err)
			h.send(map[string]any{"type": "turn.end", "stopReason": "error", "sessionId": str(msg["sessionId"]), "error": errText})
			userText := str(msg["userText"])
			if strings.TrimSpace(userText) == "" {
				userText = str(msg["text"])
			}
			h.queuePanelReply(str(msg["localSessionId"]), userText, "执行失败："+errText)
			return
		}
		h.setHostState("error", hostErrorText(err))
	}
}

func (h *Host) dispatch(typ string, msg map[string]any) error {
	switch typ {
	case "session.new", "session.use", "session.fork", "model.set", "agent.setMode", "agent.setOption":
		h.updateDesiredFromMsg(msg)
	}
	switch typ {
	case "ui.state.set":
		h.acceptStateSet(msg)
		return nil
	case "sessions.commandResult":
		h.resolveSessionCommand(msg)
		return nil
	case "session.config":
		h.applyDesiredConfigToPrepared(h.updateDesiredFromMsg(msg))
		return nil
	case "hello":
		h.sendHello()
		h.mu.Lock()
		state := h.hostState
		n := len(h.lastAgents)
		checkedAt := h.lastAgentsAt
		h.mu.Unlock()
		if n == 0 || time.Since(checkedAt) > agentScanTTL {
			if err := h.scanAgentsIfStale(); err != nil {
				log.Log("agent scan on hello failed: " + err.Error())
				if n > 0 {
					h.sendAgents()
				}
			}
		} else {
			h.sendAgents()
		}
		if state != "" && state != "starting" {
			h.send(map[string]any{"type": "status", "state": state, "uiStatePatch": true})
		}
		if state == "ready" {
			h.sendModels()
			h.sendAgentModes()
			h.sendAgentOptions()
			h.sendSkills()
		}
		return nil
	case "agents.detect":
		return h.scanAgents()
	case "agent.setEnabled":
		h.handleAgentSetEnabled(msg)
		return nil
	case "skills.refresh":
		h.handleSkillsRefresh()
		return nil
	case "release.check":
		announce, _ := msg["announce"].(bool)
		requestID := str(msg["requestId"])
		go h.checkRelease(true, announce, !announce, requestID)
		return nil
	case "agent.connect":
		providerID := providerIDFromMsg(msg)
		// 侧栏把自己记住的模式 / 配置项值一起带上来，连接后立刻交给客户端。
		if modeID := str(msg["modeId"]); modeID != "" {
			h.adoptPinnedMode(modeID, providerID)
		}
		if raw, ok := msg["optionValuesByModel"]; ok {
			h.adoptPinnedOptions(optionValuesByModelFromAny(raw), providerID)
		} else if raw, ok := msg["optionValues"]; ok {
			h.adoptPinnedOptions(legacyPinnedOptions(optionValuesFromAny(raw)), providerID)
		} else {
			// 侧栏没有带任何记忆：清空上一次 Agent 的选择，避免跨 Agent 残留。
			h.adoptPinnedOptions(nil, providerID)
		}
		return h.connectAgent(providerID, protocol.AgentPolicy(str(msg["policy"])))
	case "agent.setMode":
		return h.setAgentMode(str(msg["modeId"]), str(msg["sessionId"]), providerIDFromMsg(msg))
	case "agent.setOption":
		return h.setAgentOption(str(msg["configId"]), str(msg["value"]), str(msg["sessionId"]), str(msg["modelId"]), providerIDFromMsg(msg))
	case "agent.cancelConnect":
		return h.cancelConnect()
	case "agent.setPolicy":
		policy := protocol.AgentPolicy(str(msg["policy"]))
		h.mu.Lock()
		h.currentPolicy = policy
		runtimes := append([]*acpRuntime{}, h.runtimes...)
		h.mu.Unlock()
		for _, runtime := range runtimes {
			runtime.client.SetPolicy(policy)
		}
		return nil
	case "page.update":
		var page protocol.CurrentPage
		if raw, err := json.Marshal(msg["page"]); err == nil {
			_ = json.Unmarshal(raw, &page)
		}
		workspace.WriteCurrentPage(page)
		h.send(map[string]any{"type": "page", "page": page})
		return nil
	case "tabs.update":
		var snapshot protocol.TabsSnapshot
		if raw, err := json.Marshal(msg["snapshot"]); err == nil {
			_ = json.Unmarshal(raw, &snapshot)
		}
		workspace.WriteTabsSnapshot(snapshot)
		return nil
	case "browser.result":
		var result protocol.BrowserResult
		if raw, err := json.Marshal(msg["result"]); err == nil {
			_ = json.Unmarshal(raw, &result)
		}
		h.settlePageCommand(result.ID)
		return watch.WriteCommandResult(result)
	case "overlays":
		return h.handleOverlays(msg)
	case "native.ui":
		h.handleNativeUi(msg)
		return nil
	case "session.new":
		providerID := providerIDFromMsg(msg)
		h.mu.Lock()
		ready := len(h.runtimes) > 0 || (providerID != "" && h.providers[providerID] != nil && h.providers[providerID].agent != nil)
		h.mu.Unlock()
		if !ready {
			return errors.New("agent is not ready")
		}
		requestID := str(msg["requestId"])
		localSessionID := str(msg["localSessionId"])
		return h.enqueueSessionOp(func() error {
			runtime, err := h.acquireRuntime("", providerID)
			if err != nil {
				return err
			}
			opened, err := h.openAndAnnounce(runtime, requestID, "", runtime.client.CreateSession)
			if err == nil {
				h.recordSessionACP(localSessionID, opened.SessionID)
			}
			return err
		})
	case "session.use":
		providerID := providerIDFromMsg(msg)
		h.mu.Lock()
		ready := len(h.runtimes) > 0 || (providerID != "" && h.providers[providerID] != nil && h.providers[providerID].agent != nil)
		h.mu.Unlock()
		if !ready {
			return errors.New("agent is not ready")
		}
		sessionID := str(msg["sessionId"])
		requestID := str(msg["requestId"])
		return h.enqueueSessionOp(func() error {
			if running := h.runtimeBySession(sessionID); h.isPrompting(running) {
				// running:true 是面板重开后认定「在跑」的第二条独立来源（第一条是 SW 的
				// turns.running）。少了它，本地绑定晚到的面板会把在跑会话当空闲，用户发的
				// 消息会被下面的 prompt.busy 挡回来——这正是「重开侧栏后任务像没在跑」的来源。
				h.send(map[string]any{"type": "session", "sessionId": sessionID, "replay": true, "running": true, "requestId": requestID})
				return nil
			}
			runtime, err := h.acquireRuntime(sessionID, providerID)
			if err != nil {
				return err
			}
			opened, err := h.openAndAnnounce(runtime, requestID, sessionID, func() (acp.SessionOpen, error) {
				return runtime.client.UseSession(sessionID)
			})
			if err == nil {
				h.recordSessionACP(str(msg["localSessionId"]), opened.SessionID)
			}
			return err
		})
	case "session.fork":
		providerID := providerIDFromMsg(msg)
		h.mu.Lock()
		ready := len(h.runtimes) > 0 || (providerID != "" && h.providers[providerID] != nil && h.providers[providerID].agent != nil)
		h.mu.Unlock()
		if !ready {
			return errors.New("agent is not ready")
		}
		sessionID := str(msg["sessionId"])
		requestID := str(msg["requestId"])
		localSessionID := str(msg["localSessionId"])
		return h.enqueueSessionOp(func() error {
			runtime, err := h.acquireRuntime("", providerID)
			if err != nil {
				return err
			}
			opened, err := h.openAndAnnounce(runtime, requestID, sessionID, func() (acp.SessionOpen, error) {
				return runtime.client.ForkSession(sessionID)
			})
			if err == nil {
				h.recordSessionACP(localSessionID, opened.SessionID)
			}
			return err
		})
	case "peer.probe":
		requestID := str(msg["requestId"])
		target := str(msg["target"])
		installed := target == "" || target == "vscode"
		if installed {
			installed = peer.EditorExtensionInstalled()
		}
		h.send(map[string]any{
			"type":      "peer.probed",
			"requestId": requestID,
			"target":    target,
			"installed": installed,
		})
		return nil
	case "fs.pick":
		requestID := str(msg["requestId"])
		mode := pick.ParseMode(str(msg["mode"]))
		log.Log("opening file picker")
		items, cancelled, err := pick.LocalPaths(mode)
		if err != nil {
			h.send(map[string]any{"type": "fs.picked", "requestId": requestID, "items": []any{}, "error": err.Error()})
			return nil
		}
		if items == nil {
			items = []protocol.AttachmentItem{}
		}
		out := map[string]any{"type": "fs.picked", "requestId": requestID, "items": items}
		if cancelled {
			out["cancelled"] = true
		}
		h.send(out)
		return nil
	case "fs.reveal":
		path := str(msg["path"])
		if err := reveal.Path(path); err != nil {
			log.Log("fs.reveal: " + err.Error())
			out := map[string]any{"type": "fs.revealed", "path": path, "error": err.Error()}
			if errors.Is(err, reveal.ErrNotFound) {
				out["missing"] = true
			}
			h.send(out)
		}
		return nil
	case "fs.openDir":
		path := str(msg["path"])
		if err := reveal.Dir(path); err != nil {
			log.Log("fs.openDir: " + err.Error())
		}
		return nil
	case "fs.save":
		requestID := str(msg["requestId"])
		item, err := workspace.SavePastedJPEG(str(msg["imageBase64"]), str(msg["name"]))
		if err != nil {
			h.send(map[string]any{"type": "fs.saved", "requestId": requestID, "items": []any{}, "error": err.Error()})
			return nil
		}
		log.Log("saved paste " + item.Path)
		h.send(map[string]any{"type": "fs.saved", "requestId": requestID, "items": []protocol.AttachmentItem{item}})
		return nil
	case "fs.upload":
		requestID := str(msg["requestId"])
		items, err := workspace.SaveUploaded(str(msg["name"]), str(msg["dir"]), str(msg["base64"]))
		if err != nil {
			h.send(map[string]any{"type": "fs.uploaded", "requestId": requestID, "items": []any{}, "error": err.Error()})
			return nil
		}
		log.Log("saved drop " + str(msg["name"]))
		h.send(map[string]any{"type": "fs.uploaded", "requestId": requestID, "items": items})
		return nil
	case "fs.preview":
		requestID := str(msg["requestId"])
		path := str(msg["path"])
		go h.previewImage(requestID, path)
		return nil
	case "fs.read":
		requestID := str(msg["requestId"])
		path := str(msg["path"])
		go h.readFile(requestID, path)
		return nil
	case "models.refresh":
		h.handleModelsRefresh(msg)
		return nil
	case "model.set":
		modelID := str(msg["modelId"])
		sessionID := str(msg["sessionId"])
		providerID := providerIDFromMsg(msg)
		if providerID == "" {
			if runtime := h.runtimeBySession(sessionID); runtime != nil {
				providerID = runtimeProviderID(runtime, h.activeProvider)
			} else {
				h.mu.Lock()
				providerID = h.activeProvider
				h.mu.Unlock()
			}
		}
		h.mu.Lock()
		p := h.stateForLocked(providerID)
		if p != nil {
			p.pendingModelID = modelID
			p.catalog.CurrentID = modelID
			if h.activeProvider == providerID {
				h.pendingModelID = modelID
				h.catalog.CurrentID = modelID
			}
		}
		h.mu.Unlock()
		if models.IsUnsetModel(modelID) {
			h.sendModelsFor(providerID)
			return nil
		}
		if sessionID == "" {
			// Virtual sessions (feishu-main and pre-binding composer state) have no
			// ACP session id. Apply the model to an unbound prepared session or cached
			// option definitions instead of hijacking a session-bound runtime.
			h.applyVirtualModel(modelID, providerID)
			h.sendModelsFor(providerID)
			return nil
		}
		// 只作用于已持有该会话的进程；找不到就只记 pending（下次打开该会话时
		// applyPendingModel 会补上）。不得抢别的空闲进程做 session/load——那会
		// 静默换掉别人会话的绑定，是串戏的源头之一。
		runtime := h.runtimeBySession(sessionID)
		if runtime == nil || h.isPrompting(runtime) || runtimeProviderID(runtime, providerID) != providerID {
			h.sendModelsFor(providerID)
			return nil
		}
		if err := h.applyModel(runtime, modelID); err != nil {
			log.Log("apply model skipped: " + err.Error())
		}
		h.sendModelsFor(providerID)
		return nil
	case "connectors.command":
		return h.handleConnectorCommand(msg)
	case "prompt":
		return h.handlePrompt(msg)
	case "selection.run":
		// 划词工具条（翻译 / 搜索）：隐藏通道，不进当前会话。错误自己回报，不抛给 dispatch。
		h.runSelection(msg)
		return nil
	case "permissions.status":
		h.handlePermissionsStatus(msg)
		return nil
	case "permissions.open":
		h.handlePermissionsOpen(msg)
		return nil
	case "title.generate":
		// 标题总结走一次性隐藏 ACP 会话，同样自己回报，不进聊天上下文。
		h.handleTitleGenerate(msg)
		return nil
	case "automation.list":
		h.handleAutomationList(msg)
		return nil
	case "automation.models":
		h.handleAutomationModels(msg)
		return nil
	case "automation.cron.save":
		h.handleAutomationCronSave(msg)
		return nil
	case "automation.cron.delete":
		h.handleAutomationCronDelete(msg)
		return nil
	case "automation.cron.setEnabled":
		h.handleAutomationCronSetEnabled(msg)
		return nil
	case "automation.crons.markViewed":
		h.handleAutomationCronsMarkViewed(msg)
		return nil
	case "automation.cron.run":
		h.handleAutomationCronRun(msg)
		return nil
	case "automation.run.get":
		h.handleAutomationRunGet(msg)
		return nil
	case "automation.run.stop":
		h.handleAutomationRunStop(msg)
		return nil
	case "automation.quick.save":
		h.handleAutomationQuickSave(msg)
		return nil
	case "automation.quick.delete":
		h.handleAutomationQuickDelete(msg)
		return nil
	case "automation.quick.setEnabled":
		h.handleAutomationQuickSetEnabled(msg)
		return nil
	case "automation.quick.used":
		h.handleAutomationQuickUsed(msg)
		return nil
	case "selection.cancel":
		h.cancelSelection(str(msg["requestId"]))
		return nil
	case "form.result":
		// 用户在侧栏提交 / 取消了一张表单：扩展只回字段名与计数，值不进这条消息。
		h.handleFormResult(msg)
		return nil
	case "session.restore":
		// 恢复归档会话：从 sessions/<id>.json 读回正文，分片回给侧栏。
		h.restoreSessionBody(str(msg["requestId"]), str(msg["id"]))
		return nil
	case "session.archive":
		// 归档：先确认正文真的在磁盘上，再把正文从索引里摘掉（见 uistate.ArchiveSessions）。
		h.archiveSessions(str(msg["requestId"]), stringList(msg["ids"]))
		return nil
	case "cancel":
		sessionID := str(msg["sessionId"])
		if sessionID == "" {
			return nil
		}
		runtime := h.runtimeBySession(sessionID)
		if runtime == nil {
			return nil
		}
		runtime.client.Cancel()
		return nil
	case "permission.reply":
		id := intFrom(msg["id"])
		if c := h.replyClient(id); c != nil {
			c.Respond(id, map[string]any{"outcome": msg["outcome"]})
		}
		h.mu.Lock()
		delete(h.rpcClients, id)
		h.mu.Unlock()
		return nil
	case "cursor.reply":
		id := intFrom(msg["id"])
		if c := h.replyClient(id); c != nil {
			c.Respond(id, msg["result"])
		}
		h.mu.Lock()
		delete(h.rpcClients, id)
		h.mu.Unlock()
		return nil
	default:
		// 扩展比 Host 新是常态（Host 只在用户跑安装 / 更新 skill 时才换）。旧 Host 遇上
		// 不认识的命令若就这么丢掉，用户看到的是「点了 / 拖了没反应」，一点线索都没有。
		// 所以带 requestId 的一律回一条明确的「不支持」，让侧栏立刻报出来并指向更新。
		log.Log("unsupported command: " + typ)
		if reply := unsupportedReply(typ, msg); reply != nil {
			h.send(reply)
		}
		return nil
	}
}

// unsupportedReply 是「本机 Host 不认识这条命令」的回执。没有 requestId 的消息（单向通知）
// 不需要回执，返回 nil。
func unsupportedReply(command string, msg map[string]any) map[string]any {
	requestID := str(msg["requestId"])
	if requestID == "" {
		return nil
	}
	return map[string]any{
		"type":      "host.unsupported",
		"requestId": requestID,
		"command":   command,
		"error":     `this host does not know the command "` + command + `"`,
	}
}

// trySteer routes a message into the current ACP turn when the selected Agent
// advertises native steering. It returns false when this is not a steering
// request or the session is no longer running, so the normal prompt path can
// take over.
func (h *Host) trySteer(msg map[string]any) bool {
	if msg["steer"] != true {
		return false
	}
	sessionID := str(msg["sessionId"])
	runtime := h.runtimeBySession(sessionID)
	if runtime == nil || !h.isPrompting(runtime) {
		return false
	}
	h.mu.Lock()
	steerable := runtime.steer
	h.mu.Unlock()
	requestID := str(msg["requestId"])
	if !steerable {
		h.sendSteerFailure(requestID, sessionID, "unsupported")
		return true
	}
	h.runSteer(runtime, requestID, str(msg["text"]))
	return true
}

func (h *Host) runSteer(runtime *acpRuntime, requestID, text string) {
	runtime.steerMu.Lock()
	defer runtime.steerMu.Unlock()
	sessionID := runtime.client.GetSessionID()
	if strings.TrimSpace(text) == "" || !h.isPrompting(runtime) {
		h.sendSteerFailure(requestID, sessionID, "turn-ended")
		return
	}
	log.Log("steer requested " + sessionID)
	stop, err := runtime.client.Steer(text)
	if err != nil {
		log.Log("steer failed " + sessionID + ": " + err.Error())
		h.sendSteerFailure(requestID, sessionID, "error")
		return
	}
	log.Log("steer accepted " + sessionID + " stop=" + stop)
	// 面板拿这条消息把「还没被读到」的标记摘掉：从这一刻起，Agent 的输出才算是在
	// 回应这条引导消息，应该渲染在它下面。
	h.send(map[string]any{
		"type":      "prompt.steerAccepted",
		"requestId": requestID,
		"sessionId": sessionID,
	})
}

func isSteerAck(update map[string]any) bool {
	if str(update["sessionUpdate"]) != "agent_message_chunk" {
		return false
	}
	text := ""
	switch content := update["content"].(type) {
	case string:
		text = content
	case map[string]any:
		text = str(content["text"])
	}
	text = strings.TrimSpace(text)
	return strings.HasPrefix(text, "⏩ Steer queued for the active turn:") ||
		strings.HasPrefix(text, "No active turn — queued for the next turn.")
}

func (h *Host) sendSteerFailure(requestID, sessionID, reason string) {
	h.send(map[string]any{
		"type":      "prompt.steerFailed",
		"requestId": requestID,
		"sessionId": sessionID,
		"reason":    reason,
	})
}

func (h *Host) handlePrompt(msg map[string]any) error {
	sessionID := str(msg["sessionId"])
	requestID := str(msg["requestId"])
	localSessionID := str(msg["localSessionId"])
	providerID := providerIDFromMsg(msg)
	h.updateDesiredFromMsg(msg)
	desired := h.sessionConfigEntry(localSessionID)
	if providerID == "" && desired != nil {
		providerID = desired.ProviderID
	}
	h.mu.Lock()
	ready := len(h.runtimes) > 0
	if !ready && providerID != "" {
		if p := h.stateForLocked(providerID); p != nil && p.agent != nil {
			ready = true
		}
	}
	h.mu.Unlock()
	if !ready {
		return errors.New("agent is not ready")
	}
	userText := str(msg["userText"])
	if strings.TrimSpace(userText) == "" {
		userText = str(msg["text"])
	}
	if msg["steer"] == true && h.trySteer(msg) {
		return nil
	}
	// 「立即发送」带上了 interrupt：先把旧一轮停下来并等它真的收尾，再走下面的
	// 绑定 / 开跑流程。顺序必须由 Host 来定 —— 侧栏自己等 turn.end 再发的话，
	// 只要那一轮没能正常返回（cancel 打空、ACP 会话 id 漂了），新消息就永远发不出去。
	if msg["interrupt"] == true {
		h.interruptTurn(sessionID)
	}
	var runtime *acpRuntime
	err := h.enqueueSessionOp(func() error {
		targetProvider := providerID
		if targetProvider == "" && desired != nil {
			targetProvider = desired.ProviderID
		}
		if sessionID != "" {
			owned := h.runtimeBySession(sessionID)
			if h.isPrompting(owned) {
				// 不静默吞掉：回执让面板把这条消息收回队列，等这一轮结束再发。否则用户
				// 看到的是「消息没了」，随后旧一轮的迟到输出还会落在新消息下面（串戏）。
				log.Log("prompt rejected, session already running " + sessionID)
				h.send(map[string]any{"type": "prompt.busy", "requestId": requestID, "sessionId": sessionID})
				return nil
			}
			next := owned
			if targetProvider == "" && next != nil {
				targetProvider = runtimeProviderID(next, h.activeProvider)
			}
			providerChanged := next != nil && targetProvider != "" && runtimeProviderID(next, targetProvider) != targetProvider
			if next == nil || providerChanged {
				var e error
				next, e = h.acquireRuntime("", targetProvider)
				if e != nil {
					return e
				}
			}
			if providerChanged {
				// The old ACP id belongs to the previous Agent; the UI provides fork context
				// in the prompt when it switches providers. Never load that id under a new Agent.
				opened, e := withBinding(h, next, next.client.CreateSession)
				if e != nil {
					return e
				}
				workspace.WriteSessionID(opened.SessionID)
				h.absorbSessionOptions(opened, next)
				h.applyPendingModel(next)
				h.applyPinnedOptions(next)
				h.applySessionDesiredToRuntime(next, desired)
				h.refreshAgentModes(next)
				h.refreshAgentOptions(next)
				h.send(sessionMessage(opened, requestID))
				h.sendModelsFor(runtimeProviderID(next, targetProvider))
				h.recordSessionACP(localSessionID, opened.SessionID)
				h.mu.Lock()
				next.prompting = true
				next.turnDone = make(chan struct{})
				h.mu.Unlock()
				runtime = next
				return nil
			}
			if next.client.GetSessionID() != sessionID {
				opened, e := withBinding(h, next, func() (acp.SessionOpen, error) {
					return next.client.UseSession(sessionID)
				})
				if e != nil {
					return e
				}
				workspace.WriteSessionID(opened.SessionID)
				h.absorbSessionOptions(opened, next)
				h.applyPinnedOptions(next)
				h.applySessionDesiredToRuntime(next, desired)
				h.refreshAgentModes(next)
				h.refreshAgentOptions(next)
				if opened.Created {
					// session/load 失败时 UseSession 会退回 session/new，这里回一条带
					// requestId 的会话回执，让侧栏把本地绑定改到新会话上。
					h.send(sessionMessage(opened, requestID))
				}
				h.recordSessionACP(localSessionID, opened.SessionID)
			} else {
				h.applyPinnedOptions(next)
				h.applySessionDesiredToRuntime(next, desired)
			}
			h.mu.Lock()
			next.prompting = true
			next.turnDone = make(chan struct{})
			h.mu.Unlock()
			runtime = next
			return nil
		}
		next, e := h.acquireRuntime("", targetProvider)
		if e != nil {
			return e
		}
		opened, e := withBinding(h, next, next.client.CreateSession)
		if e != nil {
			return e
		}
		workspace.WriteSessionID(opened.SessionID)
		h.absorbSessionOptions(opened, next)
		h.applyPendingModel(next)
		h.applyPinnedOptions(next)
		h.applySessionDesiredToRuntime(next, desired)
		h.refreshAgentModes(next)
		h.refreshAgentOptions(next)
		pid := runtimeProviderID(next, targetProvider)
		h.mu.Lock()
		p := h.stateForLocked(pid)
		empty := p == nil || len(p.catalog.Models) == 0
		h.mu.Unlock()
		if empty {
			h.refreshModelsFor(pid)
			h.applyFallbackModelsFor(pid)
		}
		h.send(sessionMessage(opened, ""))
		h.sendModelsFor(pid)
		h.recordSessionACP(localSessionID, opened.SessionID)
		h.mu.Lock()
		next.prompting = true
		next.turnDone = make(chan struct{})
		h.mu.Unlock()
		runtime = next
		return nil
	})
	if err != nil {
		return err
	}
	if runtime == nil {
		// 会话正在跑、而这次也没有要求打断：保持原有的“忽略”语义，不改老行为。
		return nil
	}
	prefix := ""
	if page, ok := msg["currentPage"].(map[string]any); ok {
		title := str(page["title"])
		url := str(page["url"])
		if title != "" || url != "" {
			prefix = "[Current tab] " + title + " — " + url + "\n\n"
		}
	}
	// skill 的 `/name` 前缀必须排在**所有东西**前面（包括上面的当前标签页块）：斜杠调用只有
	// 落在最前才会被 CLI 当 skill 用。
	skillPrefix := strings.TrimSpace(str(msg["skillPrefix"]))
	if skillPrefix != "" {
		skillPrefix += "\n\n"
	}
	connectorPreamble := h.connectorPromptPreamble(runtime, localSessionID)
	turn := h.startAutoArtifactTurn(runtime)
	h.resetTurnTail(runtime)
	stop, err := runtime.client.Prompt(skillPrefix + connectorPreamble + automationPromptPreamble() + worktreePromptPreamble() + prefix + str(msg["text"]))
	finalText := h.readTurnTail(runtime)
	normalStop := err == nil && stop != "cancelled" && stop != "error"
	var autoItems []protocol.AttachmentItem
	if normalStop {
		autoItems = h.collectAutoArtifacts(runtime, turn)
	}
	interrupted, done := h.endPrompt(runtime)
	if done != nil {
		close(done)
	}
	if err != nil {
		if interrupted {
			// 被打断的那一轮报错是预期内的，按 interrupted 收尾，别走 dispatch 的错误
			// 分支：那条分支发出来的 turn.end 不带 interrupted，侧栏会把已经接上的
			// 新一轮当成结束了（正是这次要修的 bug 形态）。
			log.Log("interrupted turn ended with error: " + err.Error())
			h.send(map[string]any{"type": "turn.end", "stopReason": "cancelled", "interrupted": true, "sessionId": runtime.client.GetSessionID()})
			return nil
		}
		errText := hostErrorText(err)
		reply := strings.TrimSpace(finalText)
		if reply == "" {
			reply = "执行失败：" + errText
		}
		h.send(map[string]any{"type": "turn.end", "stopReason": "error", "sessionId": runtime.client.GetSessionID(), "error": errText})
		h.queuePanelReply(localSessionID, userText, reply)
		log.Log("handle ext error: " + errText)
		return nil
	}
	if normalStop && !interrupted {
		h.sendAutoArtifacts(runtime, autoItems)
	}
	h.send(map[string]any{"type": "turn.end", "stopReason": stop, "interrupted": interrupted, "sessionId": runtime.client.GetSessionID()})
	if !interrupted {
		reply := strings.TrimSpace(finalText)
		if reply == "" {
			switch stop {
			case "cancelled":
				reply = "已停止本轮执行"
			case "error":
				reply = "执行失败：本轮执行失败"
			default:
				reply = "（没有返回内容）"
			}
		}
		h.queuePanelReply(localSessionID, userText, reply)
	}
	return nil
}

func chunkText(content any) string {
	switch value := content.(type) {
	case string:
		return value
	case map[string]any:
		return str(value["text"])
	default:
		return ""
	}
}

func (h *Host) resetTurnTail(runtime *acpRuntime) {
	if runtime == nil {
		return
	}
	runtime.turnMu.Lock()
	runtime.turnTail.Reset()
	runtime.turnTools = map[string]bool{}
	runtime.turnMu.Unlock()
}

func (h *Host) noteTurnTail(runtime *acpRuntime, update map[string]any) {
	if runtime == nil || update == nil {
		return
	}
	switch str(update["sessionUpdate"]) {
	case "agent_message_chunk":
		text := chunkText(update["content"])
		if text == "" {
			return
		}
		runtime.turnMu.Lock()
		runtime.turnTail.WriteString(text)
		runtime.turnMu.Unlock()
	case "tool_call", "tool_call_update":
		toolID := str(update["toolCallId"])
		if toolID == "" {
			toolID = str(update["tool_call_id"])
		}
		runtime.turnMu.Lock()
		if toolID == "" || !runtime.turnTools[toolID] {
			runtime.turnTail.Reset()
			if toolID != "" {
				if runtime.turnTools == nil {
					runtime.turnTools = map[string]bool{}
				}
				runtime.turnTools[toolID] = true
			}
		}
		runtime.turnMu.Unlock()
	}
}

func (h *Host) readTurnTail(runtime *acpRuntime) string {
	if runtime == nil {
		return ""
	}
	runtime.turnMu.Lock()
	defer runtime.turnMu.Unlock()
	return strings.TrimSpace(runtime.turnTail.String())
}

// queuePanelReply pushes the final outcome of a UI-originated turn to any
// OpenSider-bound Feishu group. It is best-effort and runs after turn.end so it
// can never delay the panel's completion state.
func (h *Host) queuePanelReply(localSessionID, userText, reply string) {
	localSessionID = strings.TrimSpace(localSessionID)
	if localSessionID == "" || strings.TrimSpace(reply) == "" {
		return
	}
	store := h.ensureConnectorStore()
	c, err := store.Get(connectors.IDFeishu)
	if err != nil || c == nil || !c.Enabled || !store.IsConfigured(*c) {
		return
	}
	payload := map[string]any{
		"sessionId":   localSessionID,
		"userMessage": strings.TrimSpace(userText),
		"markdown":    strings.TrimSpace(reply),
	}
	go func() {
		if _, err := h.connectorDaemonCall("feishu.pushPanelReply", payload, 30*time.Second); err != nil {
			log.Log("connectors: push panel reply failed: " + err.Error())
		}
	}()
}

func str(v any) string {
	s, _ := v.(string)
	return s
}

func intFrom(v any) int {
	switch n := v.(type) {
	case float64:
		return int(n)
	case int:
		return n
	case json.Number:
		i, _ := n.Int64()
		return int(i)
	default:
		return 0
	}
}
