package host

import (
	"strings"

	"github.com/parksben/opensider/internal/sessioncfg"
)

// 会话配置项（`mode` / `model` 之外的那些：推理档位 `thought_level`、模型开关
// `model_config`…）在 Host 侧的状态与推送。
//
// 与模式同一套纪律：
//  1. **只代理，不发明**。集合完全来自该引擎的会话广告（解析见 internal/sessioncfg），
//     发现不到就推空集合，让侧栏不画控件——宁可没有，也不要摆一个点了没反应的假菜单。
//  2. **用户选过的值优先，并按模型分开记**。pinnedOptions 是
//     modelID → configId → value；空 modelID 是旧版扁平记忆的通配层。会话起来或
//     换模型时由 acp 侧落下去；不合法/不再广告的值自动放弃（以引擎为准）。
//
// 两个已经有专属通道的类别不在这里重复推：`mode`（走 agentModes）与 `model`（走 models）——
// 同一份状态走两条线，只会在侧栏里多出一份可能不同步的副本。

func (h *Host) sendAgentOptions() {
	h.mu.Lock()
	providerID := h.activeProvider
	p := h.stateForLocked(providerID)
	var options []sessioncfg.Option
	modelID := ""
	if p != nil {
		options = pushableOptions(p.agentOptions)
		modelID = p.agentModelID
	}
	h.mu.Unlock()
	h.sendAgentOptionsPayload(providerID, options, modelID)
}

func (h *Host) sendAgentOptionsFor(providerID string) {
	h.mu.Lock()
	p := h.stateForLocked(providerID)
	var options []sessioncfg.Option
	modelID := ""
	if p != nil {
		options = pushableOptions(p.agentOptions)
		modelID = p.agentModelID
	}
	h.mu.Unlock()
	h.sendAgentOptionsPayload(providerID, options, modelID)
}

func (h *Host) sendAgentOptionsPayload(providerID string, options []sessioncfg.Option, modelID string) {
	if options == nil {
		options = []sessioncfg.Option{}
	}
	msg := map[string]any{"type": "agentOptions", "options": options}
	if modelID != "" {
		msg["modelId"] = modelID
	}
	if providerID != "" {
		msg["providerId"] = providerID
	}
	h.send(msg)
}

// pushableOptions 去掉已有专属通道的类别，其余原样交给侧栏。侧栏渲染 `thought_level` /
// `model_config`，并原样展示 `permissions` 类别的 ACP 权限选项；不认识的类别照收不画——以后
// 要加一类，Host 不用改。
func pushableOptions(options []sessioncfg.Option) []sessioncfg.Option {
	out := make([]sessioncfg.Option, 0, len(options))
	for _, option := range options {
		switch strings.ToLower(option.Category) {
		case sessioncfg.CategoryMode, sessioncfg.CategoryModel:
			continue
		}
		out = append(out, option)
	}
	return out
}

// refreshAgentOptions 从这个进程重新读配置项并推给侧栏。
func (h *Host) refreshAgentOptions(runtime *acpRuntime) {
	if runtime == nil || runtime.client == nil {
		return
	}
	options := runtime.client.SessionOptions()
	modelID := ""
	if model, ok := sessioncfg.LookupModel(options); ok {
		modelID = model.Current
	}
	providerID := runtimeProviderID(runtime, h.activeProvider)
	h.mu.Lock()
	p := h.stateForLocked(providerID)
	if p != nil {
		p.agentOptions = options
		if modelID == "" {
			modelID = p.catalog.CurrentID
		}
		if modelID != "" {
			p.agentModelID = modelID
			h.cacheModelOptionsForLocked(p, modelID, options)
		}
		if h.activeProvider == providerID {
			h.agentOptions = p.agentOptions
			h.agentModelID = p.agentModelID
			h.modelOptions = p.modelOptions
		}
	}
	h.mu.Unlock()
	h.sendAgentOptionsFor(providerID)
}

// applyPinnedOptions 按运行中会话当前模型（没有 model 配置项时退回 Host 记录的模型）
// 把记忆值落一次；引擎不广告 model 配置项的 Claude / Cursor 也靠它用上按模型记的值。
func (h *Host) applyPinnedOptions(runtime *acpRuntime) {
	if runtime == nil || runtime.client == nil {
		return
	}
	options := runtime.client.SessionOptions()
	modelID := ""
	if model, ok := sessioncfg.LookupModel(options); ok {
		modelID = model.Current
	}
	if modelID == "" {
		providerID := runtimeProviderID(runtime, h.activeProvider)
		h.mu.Lock()
		p := h.stateForLocked(providerID)
		if p != nil {
			modelID = p.agentModelID
			if modelID == "" {
				modelID = p.catalog.CurrentID
			}
		} else {
			modelID = h.agentModelID
			if modelID == "" {
				modelID = h.catalog.CurrentID
			}
		}
		h.mu.Unlock()
	}
	runtime.client.ApplyPinnedOptionsForModel(modelID)
}

// setAgentOption 处理用户在侧栏选的配置项值。只作用于已持有该会话的进程（与 agent.setMode
// 同一套纪律：不去抢别的空闲进程做 session/load，那会静默换掉别人的会话绑定）。
func (h *Host) setAgentOption(configID, value, sessionID, modelID, providerID string) error {
	if configID == "" || value == "" {
		return nil
	}
	runtime := h.runtimeBySession(sessionID)
	if strings.TrimSpace(providerID) == "" && runtime != nil {
		providerID = runtimeProviderID(runtime, h.activeProvider)
	}
	if strings.TrimSpace(providerID) == "" {
		h.mu.Lock()
		providerID = h.activeProvider
		h.mu.Unlock()
	}
	model := strings.TrimSpace(modelID)
	if model == "" && runtime != nil && runtime.client != nil {
		if option, ok := sessioncfg.LookupModel(runtime.client.SessionOptions()); ok {
			model = option.Current
		}
	}
	h.mu.Lock()
	p := h.stateForLocked(providerID)
	var pinned map[string]map[string]string
	if p != nil {
		if p.pinnedOptions == nil {
			p.pinnedOptions = map[string]map[string]string{}
		}
		if model == "" {
			model = p.agentModelID
		}
		if model == "" {
			model = p.catalog.CurrentID
		}
		if p.pinnedOptions[model] == nil {
			p.pinnedOptions[model] = map[string]string{}
		}
		p.pinnedOptions[model][configID] = value
		if h.activeProvider == providerID {
			h.pinnedOptions = p.pinnedOptions
		}
		pinned = normalizePinnedOptions(p.pinnedOptions)
	}
	var runtimes []*acpRuntime
	for _, rt := range h.runtimes {
		if rt.client == nil || rt.utility || runtimeProviderID(rt, providerID) != providerID {
			continue
		}
		runtimes = append(runtimes, rt)
	}
	h.mu.Unlock()
	// 配置项值是客户端在创建 / 换模型时才读的记忆，这里不把最新选择同步过去，本次点选就不会生效。
	for _, rt := range runtimes {
		rt.client.SetPinnedOptionsByModel(pinned)
	}
	if runtime == nil || runtime.client == nil || runtime.utility || runtimeProviderID(runtime, providerID) != providerID {
		if sessionID == "" && h.applyVirtualAgentOption(model, configID, value, providerID) {
			return nil
		}
		// 会话还没起来：先记住，下次开会话 / 下一轮会补上。
		h.sendAgentOptionsFor(providerID)
		return nil
	}
	if h.isPrompting(runtime) {
		// Never mutate the active turn's options; it applies before the next prompt.
		h.sendAgentOptionsFor(providerID)
		return nil
	}
	runtime.client.ApplyPinnedOptionsForModel(model)
	h.refreshAgentOptions(runtime)
	return nil
}

// adoptPinnedOptions 把侧栏记住的选择交给该 Agent 的 ACP 客户端：下次开会话或换模型时由
// applySessionOptions 应用（发现不到、或值不再合法就自动放弃，不会盲发）。
func (h *Host) adoptPinnedOptions(values map[string]map[string]string, providerID string) {
	pinned := normalizePinnedOptions(values)
	h.mu.Lock()
	if strings.TrimSpace(providerID) == "" {
		providerID = h.activeProvider
	}
	p := h.stateForLocked(providerID)
	if p != nil {
		p.pinnedOptions = pinned
		if h.activeProvider == providerID {
			h.pinnedOptions = pinned
		}
	}
	var runtimes []*acpRuntime
	for _, runtime := range h.runtimes {
		if runtime.client == nil || runtime.utility || runtime.prompting {
			continue
		}
		if runtimeProviderID(runtime, providerID) == providerID {
			runtimes = append(runtimes, runtime)
		}
	}
	h.mu.Unlock()
	for _, runtime := range runtimes {
		runtime.client.SetPinnedOptionsByModel(pinned)
		// Reconnecting with remembered values (panel sends them with agent.connect) should
		// make the live session reflect them right away, not wait for the next model switch.
		h.applyPinnedOptions(runtime)
		h.refreshAgentOptions(runtime)
	}
}

// resetAgentOptions 换 Agent 时清空配置项集合：它是每家引擎自己的，不能串。注意
// **别清用户的选择**（pinnedMode / pinnedOptions）——那两个是「按 Agent 记住」的，
// 侧栏在 agent.connect 里已经按新的 Agent 设置好了，这里清掉就把记忆抹了。
func (h *Host) resetAgentOptions() {
	h.mu.Lock()
	providerID := h.activeProvider
	h.resetAgentOptionsForLocked(providerID)
	h.agentOptions = nil
	h.agentModelID = ""
	h.modelOptions = map[string][]sessioncfg.Option{}
	h.mu.Unlock()
	h.optionsProbeMu.Lock()
	h.optionsProbeNext = ""
	h.optionsProbeMu.Unlock()
}

func (h *Host) resetAgentOptionsFor(providerID string) {
	h.mu.Lock()
	h.resetAgentOptionsForLocked(providerID)
	if h.activeProvider == providerID {
		h.agentOptions = nil
		h.agentModelID = ""
		h.modelOptions = map[string][]sessioncfg.Option{}
	}
	h.mu.Unlock()
	h.optionsProbeMu.Lock()
	h.optionsProbeNext = ""
	h.optionsProbeMu.Unlock()
}

func (h *Host) resetAgentOptionsForLocked(providerID string) {
	p := h.stateForLocked(providerID)
	if p == nil {
		return
	}
	p.agentOptions = nil
	p.agentModelID = ""
	p.modelOptions = map[string][]sessioncfg.Option{}
	p.optionsProbeActive = false
	p.optionsProbeNext = ""
}

func clonePinnedOptions(values map[string]map[string]string) map[string]map[string]string {
	out := make(map[string]map[string]string, len(values))
	for modelID, options := range values {
		if len(options) == 0 {
			continue
		}
		copied := make(map[string]string, len(options))
		for configID, value := range options {
			if configID != "" && value != "" {
				copied[configID] = value
			}
		}
		if len(copied) > 0 {
			out[modelID] = copied
		}
	}
	return out
}

func normalizePinnedOptions(values map[string]map[string]string) map[string]map[string]string {
	if len(values) == 0 {
		return nil
	}
	return clonePinnedOptions(values)
}

// optionValuesFromAny 把旧版 `optionValues`（configId → value）收成字符串表。
func optionValuesFromAny(raw any) map[string]string {
	obj, ok := raw.(map[string]any)
	if !ok {
		return nil
	}
	out := map[string]string{}
	for configID, item := range obj {
		if configID == "" {
			continue
		}
		if value, ok := item.(string); ok && value != "" {
			out[configID] = value
		}
	}
	return out
}

// optionValuesByModelFromAny 把 `optionValuesByModel`（modelId → configId → value）收成表。
func optionValuesByModelFromAny(raw any) map[string]map[string]string {
	obj, ok := raw.(map[string]any)
	if !ok {
		return nil
	}
	out := map[string]map[string]string{}
	for modelID, item := range obj {
		values := optionValuesFromAny(item)
		if len(values) > 0 {
			out[modelID] = values
		}
	}
	return out
}

func legacyPinnedOptions(values map[string]string) map[string]map[string]string {
	if len(values) == 0 {
		return nil
	}
	return map[string]map[string]string{"": values}
}
