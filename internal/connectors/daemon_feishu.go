package connectors

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/parksben/opensider/internal/agentrun"
	"github.com/parksben/opensider/internal/detect"
	"github.com/parksben/opensider/internal/log"
	"github.com/parksben/opensider/internal/paths"
)

type mediaRef struct {
	Key  string
	Kind string // image | file
	Name string
}

type parsedMessage struct {
	Text        string
	Media       []mediaRef
	Unsupported bool
}

var (
	postImageMD      = regexp.MustCompile(`!\[[^\]]*\]\((img_[A-Za-z0-9_-]+)\)`)
	postImageBracket = regexp.MustCompile(`\[Image:\s*(img_[A-Za-z0-9_-]+)\]`)
	postImageTag     = regexp.MustCompile(`<img\s+([^>]+)/?>`)
	fileTagPattern   = regexp.MustCompile(`<file\s+([^>]+)/?>`)
	htmlAttrPattern  = regexp.MustCompile(`([A-Za-z_][A-Za-z0-9_-]*)="([^"]*)"`)
	imageKeyPattern  = regexp.MustCompile(`img_[A-Za-z0-9_-]+`)
	fileKeyPattern   = regexp.MustCompile(`file_[A-Za-z0-9_-]+`)
	mentionPrefixPat = regexp.MustCompile(`^[ \t\x{00a0}\x{2005}\x{2009}]+`)
)

func deepString(event map[string]any, keys ...string) string {
	if found := findStringDeep(event, keys...); found != "" {
		return found
	}
	return ""
}

func eventContentString(raw any) string {
	switch value := raw.(type) {
	case string:
		return value
	case map[string]any:
		encoded, _ := json.Marshal(value)
		return string(encoded)
	default:
		return ""
	}
}

func decodeContentMap(raw any) map[string]any {
	text := strings.TrimSpace(eventContentString(raw))
	if !strings.HasPrefix(text, "{") {
		return nil
	}
	var out map[string]any
	if err := json.Unmarshal([]byte(text), &out); err != nil {
		return nil
	}
	return out
}

func stripBotMentionPrefix(text, botName string) string {
	result := text
	name := strings.TrimSpace(botName)
	for {
		trimmed := mentionPrefixPat.ReplaceAllString(result, "")
		if name != "" && strings.HasPrefix(trimmed, "@"+name) {
			result = trimmed[len("@"+name):]
			continue
		}
		if trimmed != result {
			result = trimmed
			continue
		}
		break
	}
	return strings.TrimSpace(result)
}

func extractPostText(value any) string {
	switch typed := value.(type) {
	case string:
		return typed
	case map[string]any:
		if text := firstString(typed, "text", "content"); text != "" {
			return text
		}
	case []any:
		var parts []string
		for _, item := range typed {
			if s := extractPostText(item); s != "" {
				parts = append(parts, s)
			}
		}
		return strings.Join(parts, " ")
	}
	return ""
}

func parseFileTag(tag string) (string, string) {
	key, name := "", ""
	for _, match := range htmlAttrPattern.FindAllStringSubmatch(tag, -1) {
		if len(match) < 3 {
			continue
		}
		switch strings.ToLower(match[1]) {
		case "key", "file_key", "filekey":
			key = match[2]
		case "name", "file_name", "filename":
			name = match[2]
		}
	}
	return key, name
}

func parseMessageContent(messageType string, raw any, botName string) parsedMessage {
	result := parsedMessage{}
	content := eventContentString(raw)
	contentMap := decodeContentMap(raw)
	switch strings.ToLower(strings.TrimSpace(messageType)) {
	case "text":
		text := content
		if contentMap != nil {
			text = firstString(contentMap, "text")
		}
		result.Text = stripBotMentionPrefix(text, botName)
		return result
	case "post":
		text := content
		if contentMap != nil {
			if nested, ok := contentMap["content"]; ok {
				text = extractPostText(nested)
			} else if nested, ok := contentMap["zh_cn"]; ok {
				text = extractPostText(nested)
			} else {
				text = extractPostText(contentMap)
			}
		}
		seen := map[string]bool{}
		for _, match := range postImageMD.FindAllStringSubmatch(text, -1) {
			if len(match) > 1 && !seen[match[1]] {
				seen[match[1]] = true
				result.Media = append(result.Media, mediaRef{Key: match[1], Kind: "image", Name: "image-" + match[1]})
			}
		}
		for _, match := range postImageBracket.FindAllStringSubmatch(text, -1) {
			if len(match) > 1 && !seen[match[1]] {
				seen[match[1]] = true
				result.Media = append(result.Media, mediaRef{Key: match[1], Kind: "image", Name: "image-" + match[1]})
			}
		}
		for _, match := range postImageTag.FindAllStringSubmatch(text, -1) {
			key, _ := parseFileTag(match[1])
			if key == "" {
				continue
			}
			if !seen[key] {
				seen[key] = true
				result.Media = append(result.Media, mediaRef{Key: key, Kind: "image", Name: "image-" + key})
			}
		}
		for _, match := range fileTagPattern.FindAllStringSubmatch(text, -1) {
			key, name := parseFileTag(match[1])
			if key == "" {
				continue
			}
			if !seen[key] {
				seen[key] = true
				result.Media = append(result.Media, mediaRef{Key: key, Kind: "file", Name: name})
			}
		}
		cleaned := postImageMD.ReplaceAllString(text, " ")
		cleaned = postImageBracket.ReplaceAllString(cleaned, " ")
		cleaned = postImageTag.ReplaceAllString(cleaned, " ")
		cleaned = fileTagPattern.ReplaceAllString(cleaned, " ")
		result.Text = stripBotMentionPrefix(cleaned, botName)
		return result
	case "image":
		key := ""
		if contentMap != nil {
			key = firstString(contentMap, "image_key", "imageKey")
		}
		if key == "" {
			key = imageKeyPattern.FindString(content)
		}
		if key != "" {
			result.Media = append(result.Media, mediaRef{Key: key, Kind: "image", Name: "image-" + key})
		} else {
			result.Unsupported = true
		}
		return result
	case "file":
		key, name := "", ""
		if contentMap != nil {
			key = firstString(contentMap, "file_key", "fileKey")
			name = firstString(contentMap, "file_name", "fileName")
		}
		if key == "" {
			if tag := fileTagPattern.FindString(content); tag != "" {
				key, name = parseFileTag(tag)
			}
		}
		if key == "" {
			key = fileKeyPattern.FindString(content)
		}
		if key != "" {
			if name == "" {
				name = key
			}
			result.Media = append(result.Media, mediaRef{Key: key, Kind: "file", Name: name})
		} else {
			result.Unsupported = true
		}
		return result
	case "audio", "media", "sticker":
		result.Unsupported = true
		return result
	default:
		result.Unsupported = true
		return result
	}
}

func mentionsBotAndAll(event map[string]any, botName, botOpenID string) (bool, bool) {
	content := eventContentString(event["content"])
	atAll := strings.Contains(content, "@_all") || strings.Contains(content, "@所有人")
	mentionsBot := false
	if rawMentions, ok := event["mentions"]; ok {
		if items, ok := rawMentions.([]any); ok {
			for _, item := range items {
				mention, ok := item.(map[string]any)
				if !ok {
					continue
				}
				id := extractMentionID(mention["id"])
				name := firstString(mention, "name")
				if botOpenID != "" && id == botOpenID {
					mentionsBot = true
					break
				}
				if botName != "" && name == botName {
					mentionsBot = true
					break
				}
			}
		}
	}
	if !mentionsBot && botName != "" && content != "" {
		if strings.Contains(content, "@"+botName) && !strings.Contains(content, "@_all") {
			mentionsBot = true
		}
	}
	return mentionsBot, atAll
}

func extractMentionID(value any) string {
	switch typed := value.(type) {
	case string:
		return typed
	case map[string]any:
		return firstString(typed, "open_id", "openId", "user_id", "userId", "id")
	default:
		return ""
	}
}

func (d *Daemon) feishuConnector() (*Connector, string, error) {
	c, err := d.store.Get(IDFeishu)
	if err != nil {
		return nil, "", err
	}
	if !c.Enabled || !d.store.IsConfigured(*c) {
		return nil, "", errors.New("Feishu connector is not enabled or configured")
	}
	profile := strings.TrimSpace(c.Config["profile"])
	if profile == "" {
		return nil, "", errors.New("Feishu profile is missing")
	}
	return c, profile, nil
}

func (d *Daemon) ensureBotIdentity(profile string) BotIdentity {
	current := d.currentBot()
	if current.OpenID != "" || current.Name != "" {
		return current
	}
	if info, err := GetBotInfo(profile); err == nil {
		d.mu.Lock()
		d.bot = info
		d.mu.Unlock()
		return info
	}
	return current
}

func (d *Daemon) currentBot() BotIdentity {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.bot
}

func (d *Daemon) startTaskReaction(profile string, task *chatTask) {
	if task == nil || !task.UseReaction || strings.TrimSpace(task.MessageID) == "" {
		return
	}
	done := make(chan struct{})
	task.reactionDone = done
	messageID := task.MessageID
	go func() {
		defer close(done)
		reactionID, err := AddReaction(profile, messageID, "OnIt")
		if err != nil {
			log.Log("connectors: add reaction failed: " + err.Error())
			return
		}
		task.ReactionID = reactionID
	}()
}

func (d *Daemon) waitTaskReaction(task *chatTask) {
	if task != nil && task.reactionDone != nil {
		<-task.reactionDone
	}
}

func (d *Daemon) removeTaskReaction(profile string, task *chatTask) {
	if task == nil {
		return
	}
	d.waitTaskReaction(task)
	if strings.TrimSpace(task.ReactionID) == "" {
		return
	}
	targetProfile := strings.TrimSpace(profile)
	if targetProfile == "" {
		targetProfile = strings.TrimSpace(task.Profile)
	}
	if targetProfile != "" {
		if err := RemoveReaction(targetProfile, task.MessageID, task.ReactionID); err != nil {
			log.Log("connectors: remove reaction failed: " + err.Error())
		}
	}
	task.ReactionID = ""
}

func (d *Daemon) handleMessageEvent(event map[string]any) {
	_, profile, err := d.feishuConnector()
	if err != nil {
		return
	}
	messageID := deepString(event, "message_id", "messageId")
	if messageID == "" {
		return
	}
	if MarkProcessed("msg:" + messageID) {
		return
	}
	messageType := deepString(event, "message_type", "messageType")
	chatID := deepString(event, "chat_id", "chatId")
	chatType := strings.ToLower(deepString(event, "chat_type", "chatType"))
	senderType := strings.ToLower(deepString(event, "sender_type", "senderType"))
	if chatID == "" {
		return
	}
	bot := d.ensureBotIdentity(profile)
	senderID := deepString(event, "sender_id", "senderId")
	if senderType == "app" || senderType == "bot" || (bot.OpenID != "" && senderID == bot.OpenID) {
		return
	}
	if senderID == "" {
		senderID = extractMentionID(event["sender_id"])
	}
	content := event["content"]
	if chatType == "" {
		chatType = "group"
	}
	if chatType == "p2p" {
		d.handleP2PMessage(profile, event, messageID, chatID, senderID, messageType, content, bot)
		return
	}
	d.handleGroupMessage(profile, event, messageID, chatID, senderID, messageType, content, bot)
}

func (d *Daemon) handleP2PMessage(profile string, event map[string]any, messageID, chatID, senderID, messageType string, content any, bot BotIdentity) {
	d.groupMu.Lock()
	defer d.groupMu.Unlock()
	state, err := LoadFeishuState()
	if err != nil {
		return
	}
	connector, err := d.store.Get(IDFeishu)
	if err != nil {
		return
	}
	owner := strings.TrimSpace(connector.Config["ownerOpenId"])
	if owner == "" {
		owner = strings.TrimSpace(state.OwnerOpenID)
	}
	if owner == "" && senderID != "" {
		owner = senderID
		state.OwnerOpenID = senderID
		_ = SaveFeishuState(state)
	}
	if senderID != "" && owner != "" && senderID != owner {
		return
	}
	if state.MainChatID != chatID {
		state.MainChatID = chatID
		_ = SaveFeishuState(state)
	}
	parsed := parseMessageContent(messageType, content, bot.Name)
	if parsed.Unsupported {
		_, _ = SendText(profile, chatID, "", "暂不支持这种消息类型；目前支持文本、富文本、图片和文件。")
		return
	}
	if strings.TrimSpace(parsed.Text) == "" && len(parsed.Media) == 0 {
		return
	}
	displayText := parsed.Text
	if displayText == "" {
		if len(parsed.Media) > 0 && parsed.Media[0].Kind == "image" {
			displayText = "[图片]"
		} else {
			displayText = "[文件]"
		}
	}
	allowed := map[string]bool{}
	if owner != "" {
		allowed[owner] = true
	}
	task := &chatTask{
		Kind:           "main",
		ChatID:         FeishuMainSessionID,
		ReplyChatID:    chatID,
		SessionID:      FeishuMainSessionID,
		MessageID:      messageID,
		ReplyToMessage: true,
		UserText:       displayText,
		PromptText:     parsed.Text,
		Media:          parsed.Media,
		SenderID:       senderID,
		SenderName:     state.OwnerName,
		Profile:        profile,
		UseReaction:    true,
		Allowed:        allowed,
	}
	d.startTaskReaction(profile, task)
	d.enqueueTask(task)
}

func (d *Daemon) handleGroupMessage(profile string, event map[string]any, messageID, chatID, senderID, messageType string, content any, bot BotIdentity) {
	d.groupMu.Lock()
	defer d.groupMu.Unlock()
	state, err := LoadFeishuState()
	if err != nil {
		return
	}
	binding := BindingByChat(state, chatID)
	if binding == nil {
		binding, err = d.ensureExternalBinding(profile, state, chatID, bot)
		if err != nil || binding == nil {
			return
		}
	}
	mentionsBot, atAll := mentionsBotAndAll(event, bot.Name, bot.OpenID)
	ownerID, ownerName := d.feishuOwner(state)
	if shouldDenyGroupSender(binding, senderID, ownerID) {
		if mentionsBot {
			_, _ = SendText(profile, chatID, "", otherUserDeniedText(ownerName))
		}
		return
	}
	if !mentionsBot {
		if binding.MembersCheckedAt == 0 || time.Since(time.UnixMilli(binding.MembersCheckedAt)) > 30*time.Second {
			// Fetch members outside groupMu so a slow lark-cli call cannot block panel commands.
			memberChatID := binding.ChatID
			d.groupMu.Unlock()
			members, fetchErr := ChatMembersList(profile, memberChatID)
			d.groupMu.Lock()
			if fetchErr != nil {
				log.Log("connectors: refresh members failed: " + fetchErr.Error())
			} else if fresh, loadErr := LoadFeishuState(); loadErr == nil {
				if refreshed := BindingByChat(fresh, chatID); refreshed != nil {
					d.applyBindingMembers(refreshed, members, profile, true)
					if err := SaveFeishuState(fresh); err != nil {
						log.Log("connectors: save state failed: " + err.Error())
					} else {
						state = fresh
						binding = refreshed
					}
				}
			}
		}
	}
	if !shouldRespondGroup(binding, mentionsBot, atAll) {
		return
	}
	parsed := parseMessageContent(messageType, content, bot.Name)
	if parsed.Unsupported {
		_, _ = SendText(profile, chatID, "", "暂不支持这种消息类型；目前支持文本、富文本、图片和文件。")
		return
	}
	if strings.TrimSpace(parsed.Text) == "" && len(parsed.Media) == 0 {
		return
	}
	displayText := parsed.Text
	if displayText == "" {
		if len(parsed.Media) > 0 && parsed.Media[0].Kind == "image" {
			displayText = "[图片]"
		} else {
			displayText = "[文件]"
		}
	}
	allowed := map[string]bool{}
	if state.OwnerOpenID != "" {
		allowed[state.OwnerOpenID] = true
	}
	if senderID != "" {
		allowed[senderID] = true
	}
	senderName := ""
	if binding.Origin == "external" && senderID != "" {
		senderName = d.externalGroupSenderName(state, binding, profile, senderID, ownerID, ownerName)
	}
	task := &chatTask{
		Kind:           "group",
		ChatID:         chatID,
		ReplyChatID:    chatID,
		SessionID:      binding.SessionID,
		ChatName:       binding.Name,
		MessageID:      messageID,
		ReplyToMessage: true,
		UserText:       displayText,
		PromptText:     parsed.Text,
		Media:          parsed.Media,
		SenderID:       senderID,
		SenderName:     senderName,
		Profile:        profile,
		ProviderID:     binding.ProviderID,
		ModelID:        binding.ModelID,
		Cwd:            binding.Cwd,
		UseReaction:    true,
		Allowed:        allowed,
		Origin:         binding.Origin,
	}
	d.startTaskReaction(profile, task)
	d.enqueueTask(task)
}

func (d *Daemon) externalGroupSenderName(state *FeishuState, binding *FeishuBinding, profile, senderID, ownerID, ownerName string) string {
	name := strings.TrimSpace(binding.HumanNames[senderID])
	if name == "" {
		if err := d.refreshBindingMembersLocked(state, binding, profile, false); err == nil {
			_ = SaveFeishuState(state)
			name = strings.TrimSpace(binding.HumanNames[senderID])
		}
	}
	if name == "" && senderID == ownerID {
		name = ownerName
	}
	if name == "" {
		name = senderID
	}
	return name
}

func shouldRespondGroup(binding *FeishuBinding, mentionsBot, atAll bool) bool {
	if binding == nil {
		return false
	}
	if binding.MemberCount == 1 {
		return true
	}
	if mentionsBot {
		return true
	}
	return atAll && binding.RespondToAll
}

func (d *Daemon) feishuOwner(state *FeishuState) (string, string) {
	ownerID, ownerName := "", ""
	if connector, err := d.store.Get(IDFeishu); err == nil && connector != nil {
		ownerID = strings.TrimSpace(connector.Config["ownerOpenId"])
		ownerName = strings.TrimSpace(connector.Config["ownerName"])
	}
	if state != nil {
		if ownerID == "" {
			ownerID = strings.TrimSpace(state.OwnerOpenID)
		}
		if ownerName == "" {
			ownerName = strings.TrimSpace(state.OwnerName)
		}
	}
	if ownerName == "" {
		ownerName = "管理员"
	}
	return ownerID, ownerName
}

func shouldDenyGroupSender(binding *FeishuBinding, senderID, ownerID string) bool {
	if binding == nil || binding.RespondToOthers {
		return false
	}
	sender := strings.TrimSpace(senderID)
	owner := strings.TrimSpace(ownerID)
	if sender == "" || owner == "" {
		return false
	}
	return sender != owner
}

func otherUserDeniedText(ownerName string) string {
	name := strings.TrimSpace(ownerName)
	if name == "" {
		name = "管理员"
	}
	return "您当前无权与机器人聊天，如需开通请联系 " + name
}

func (d *Daemon) refreshBindingMembersLocked(state *FeishuState, binding *FeishuBinding, profile string, notify bool) error {
	members, err := ChatMembersList(profile, binding.ChatID)
	if err != nil {
		return err
	}
	d.applyBindingMembers(binding, members, profile, notify)
	return nil
}

// applyBindingMembers writes a fetched member snapshot onto the binding. The network fetch
// happens before this call so a slow lark-cli request never runs under groupMu.
func (d *Daemon) applyBindingMembers(binding *FeishuBinding, members ChatMembers, profile string, notify bool) {
	wasMulti := binding.MemberCount > 1
	binding.Humans = make([]string, 0, len(members.Users))
	binding.HumanNames = make(map[string]string, len(members.Users))
	for _, member := range members.Users {
		binding.Humans = append(binding.Humans, member.ID)
		if name := strings.TrimSpace(member.Name); name != "" {
			binding.HumanNames[member.ID] = name
		}
	}
	binding.Bots = make([]string, 0, len(members.Bots))
	for _, member := range members.Bots {
		binding.Bots = append(binding.Bots, member.ID)
	}
	binding.MemberCount = len(members.Users)
	binding.MembersCheckedAt = time.Now().UnixMilli()
	binding.UpdatedAt = binding.MembersCheckedAt
	isMulti := binding.MemberCount > 1
	if isMulti && !binding.MultiUserNotified && notify {
		binding.MultiUserNotified = true
		chatID := binding.ChatID
		go d.sendMultiUserNotice(profile, &FeishuBinding{ChatID: chatID})
	} else if !isMulti {
		binding.MultiUserNotified = false
	}
	if wasMulti != isMulti {
		d.broadcastEvent("feishu.binding", map[string]any{
			"chatId":    binding.ChatID,
			"sessionId": binding.SessionID,
			"binding":   binding,
		})
	}
}

func (d *Daemon) sendMultiUserNotice(profile string, binding *FeishuBinding) {
	text := "现在群里有其他成员了。为避免打扰，只有明确 @我 时我才会回复；群主可以在 OpenSider 连接器设置里调整是否响应 @所有人。"
	card := BuildMarkdownCard("群聊模式已切换", text)
	if _, err := SendCard(profile, binding.ChatID, "", card, "multi-"+binding.ChatID); err != nil {
		log.Log("connectors: multi-user notice failed: " + err.Error())
	}
}

func (d *Daemon) handleMemberEvent(event map[string]any) {
	_, profile, err := d.feishuConnector()
	if err != nil {
		return
	}
	chatID := deepString(event, "chat_id", "chatId")
	if chatID == "" {
		return
	}
	members, err := ChatMembersList(profile, chatID)
	if err != nil {
		log.Log("connectors: refresh members failed: " + err.Error())
		return
	}
	d.groupMu.Lock()
	defer d.groupMu.Unlock()
	state, err := LoadFeishuState()
	if err != nil {
		return
	}
	binding := BindingByChat(state, chatID)
	if binding == nil {
		return
	}
	d.applyBindingMembers(binding, members, profile, true)
	_ = SaveFeishuState(state)
}

func (d *Daemon) groupPollLoop(ctx context.Context, profile string) {
	interval := d.groupPollEvery
	if interval <= 0 {
		interval = 30 * time.Second
	}
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			pollCtx, cancel := context.WithTimeout(ctx, 25*time.Second)
			_, err := d.syncGroups(pollCtx, profile, false)
			cancel()
			if err != nil && ctx.Err() == nil {
				log.Log("connectors: group sync failed: " + err.Error())
			}
		}
	}
}

func newExternalFeishuBinding(chatID string, chat ChatInfo, bot BotIdentity) *FeishuBinding {
	now := time.Now().UnixMilli()
	return &FeishuBinding{
		ChatID:            chatID,
		Name:              chat.Name,
		SessionID:         feishuGroupSessionID(chatID),
		Origin:            "external",
		CanDissolve:       bot.OpenID != "" && strings.TrimSpace(chat.OwnerID) == bot.OpenID,
		MultiUserNotified: true,
		CreatedAt:         now,
		UpdatedAt:         now,
	}
}

func (d *Daemon) ensureExternalBinding(profile string, state *FeishuState, chatID string, bot BotIdentity) (*FeishuBinding, error) {
	if binding := BindingByChat(state, chatID); binding != nil {
		return binding, nil
	}
	chat := ChatInfo{ID: chatID}
	if info, err := GetChatInfo(profile, chatID); err == nil {
		chat = info
	}
	if strings.EqualFold(strings.TrimSpace(chat.Mode), "p2p") {
		return nil, errors.New("p2p chat is not a group")
	}
	binding := newExternalFeishuBinding(chatID, chat, bot)
	state.Bindings[chatID] = binding
	if err := d.refreshBindingMembersLocked(state, binding, profile, false); err != nil {
		log.Log("connectors: refresh members failed: " + err.Error())
	}
	if err := SaveFeishuState(state); err != nil {
		delete(state.Bindings, chatID)
		return nil, err
	}
	d.broadcastEvent("feishu.binding", map[string]any{
		"chatId":    binding.ChatID,
		"sessionId": binding.SessionID,
		"binding":   binding,
	})
	return binding, nil
}

func (d *Daemon) repairExternalBindingsLocked(state *FeishuState) bool {
	if state == nil || len(state.Bindings) == 0 {
		return false
	}
	needsRepair := false
	for _, binding := range state.Bindings {
		if binding != nil && binding.Origin == "external" && strings.HasPrefix(strings.TrimSpace(binding.SessionID), "feishu-group-") {
			needsRepair = true
			break
		}
	}
	if !needsRepair {
		return false
	}
	type journalBinding struct {
		event     JournalEvent
		sessionID string
	}
	candidates := map[string]journalBinding{}
	entries, err := os.ReadDir(paths.ConnectorJournalDir())
	if err != nil {
		return false
	}
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".jsonl") {
			continue
		}
		fileSessionID := strings.TrimSuffix(entry.Name(), ".jsonl")
		if fileSessionID == FeishuMainSessionID || strings.HasPrefix(fileSessionID, "feishu-group-") {
			continue
		}
		events, err := ReadJournal(fileSessionID)
		if err != nil {
			continue
		}
		for _, event := range events {
			if event.Type != "binding" {
				continue
			}
			chatID := strings.TrimSpace(event.ChatID)
			target := strings.TrimSpace(event.SessionID)
			if target == "" {
				target = fileSessionID
			}
			if chatID == "" || target == FeishuMainSessionID || strings.HasPrefix(target, "feishu-group-") {
				continue
			}
			current, ok := candidates[chatID]
			if !ok || event.CreatedAt >= current.event.CreatedAt {
				candidates[chatID] = journalBinding{event: event, sessionID: target}
			}
		}
	}
	if len(candidates) == 0 {
		return false
	}
	now := time.Now().UnixMilli()
	changed := false
	for chatID, binding := range state.Bindings {
		if binding == nil || binding.Origin != "external" || !strings.HasPrefix(strings.TrimSpace(binding.SessionID), "feishu-group-") {
			continue
		}
		candidate, ok := candidates[strings.TrimSpace(chatID)]
		if !ok || candidate.sessionID == "" {
			continue
		}
		binding.SessionID = candidate.sessionID
		binding.Origin = "session"
		binding.CanDissolve = true
		if binding.ProviderID == "" {
			binding.ProviderID = firstNonEmpty(candidate.event.ProviderID, candidate.event.ACPSessionProvider)
		}
		if binding.ModelID == "" {
			binding.ModelID = candidate.event.ModelID
		}
		if binding.Cwd == "" {
			binding.Cwd = candidate.event.Cwd
		}
		if binding.ACPSessionID == "" {
			binding.ACPSessionID = candidate.event.ACPSessionID
		}
		if binding.ACPSessionProvider == "" {
			binding.ACPSessionProvider = candidate.event.ACPSessionProvider
		}
		binding.UpdatedAt = now
		changed = true
	}
	return changed
}

func (d *Daemon) syncGroups(ctx context.Context, profile string, forceMembers bool) ([]map[string]any, error) {
	// Network calls run outside groupMu: the periodic poll must never block panel sends
	// or cancellation while lark-cli is slow.
	chats, err := ChatList(profile)
	if err != nil {
		return nil, err
	}
	bot := d.ensureBotIdentity(profile)
	live := map[string]ChatInfo{}
	for _, chat := range chats {
		live[chat.ID] = chat
	}
	d.groupMu.Lock()
	state, err := LoadFeishuState()
	if err != nil {
		d.groupMu.Unlock()
		return nil, err
	}
	removed := []map[string]any{}
	changed := d.repairExternalBindingsLocked(state)
	now := time.Now().UnixMilli()
	for chatID, binding := range state.Bindings {
		if binding == nil {
			delete(state.Bindings, chatID)
			changed = true
			continue
		}
		if _, ok := live[chatID]; !ok {
			// ChatList can briefly omit a newly created group; do not drop its
			// session binding during this window.
			if binding.CreatedAt > 0 && now-binding.CreatedAt < int64(2*time.Minute/time.Millisecond) {
				continue
			}
			RemoveBinding(state, chatID)
			changed = true
			if binding.Origin == "bridge" {
				_ = ClearJournal(binding.SessionID)
			}
			info := map[string]any{
				"chatId":       binding.ChatID,
				"sessionId":    binding.SessionID,
				"origin":       binding.Origin,
				"clearSession": binding.Origin == "bridge",
			}
			removed = append(removed, info)
			d.broadcastEvent("feishu.binding.removed", info)
			continue
		}
	}
	for chatID, chat := range live {
		binding := state.Bindings[chatID]
		if binding == nil {
			if strings.EqualFold(strings.TrimSpace(chat.Mode), "p2p") {
				continue
			}
			binding = newExternalFeishuBinding(chatID, chat, bot)
			state.Bindings[chatID] = binding
			changed = true
		}
		if chat.Name != "" && binding.Name != chat.Name {
			binding.Name = chat.Name
			binding.UpdatedAt = now
			changed = true
		}
		canDissolve := binding.Origin == "session" || binding.Origin == "bridge" ||
			(bot.OpenID != "" && strings.TrimSpace(chat.OwnerID) == bot.OpenID)
		if binding.CanDissolve != canDissolve {
			binding.CanDissolve = canDissolve
			binding.UpdatedAt = now
			changed = true
		}
	}
	refresh := []string{}
	for chatID, binding := range state.Bindings {
		if binding == nil {
			continue
		}
		if _, ok := live[chatID]; !ok {
			continue
		}
		if forceMembers || binding.MembersCheckedAt == 0 || time.Since(time.UnixMilli(binding.MembersCheckedAt)) > 2*time.Minute {
			refresh = append(refresh, chatID)
		}
	}
	if changed {
		if err := SaveFeishuState(state); err != nil {
			d.groupMu.Unlock()
			return removed, err
		}
	}
	snapshot := bindingsSlice(state)
	d.groupMu.Unlock()

	members := map[string]ChatMembers{}
	for _, chatID := range refresh {
		list, err := ChatMembersList(profile, chatID)
		if err != nil {
			log.Log("connectors: refresh members failed: " + err.Error())
			continue
		}
		members[chatID] = list
	}
	if len(members) > 0 {
		d.groupMu.Lock()
		if latest, loadErr := LoadFeishuState(); loadErr == nil {
			updated := false
			for chatID, list := range members {
				binding := latest.Bindings[chatID]
				if binding == nil {
					continue
				}
				d.applyBindingMembers(binding, list, profile, true)
				updated = true
			}
			if updated {
				if err := SaveFeishuState(latest); err != nil {
					log.Log("connectors: save state failed: " + err.Error())
				} else {
					snapshot = bindingsSlice(latest)
				}
			}
		}
		d.groupMu.Unlock()
	}
	d.broadcastEvent("feishu.bindings", map[string]any{"bindings": snapshot})
	return removed, nil
}

// pushPanelReply sends the conclusion of a UI-originated turn to an OpenSider-created
// or bridge-bound Feishu group. External groups are intentionally skipped.
func (d *Daemon) pushPanelReply(sessionID, userMessage, markdown string) (map[string]any, error) {
	_, profile, err := d.feishuConnector()
	if err != nil {
		return nil, err
	}
	sid := strings.TrimSpace(sessionID)
	if sid == "" {
		return nil, errors.New("session id is required")
	}
	if sid == FeishuMainSessionID {
		return map[string]any{"skipped": true}, nil
	}
	text := strings.TrimSpace(markdown)
	if text == "" {
		text = "（没有返回内容）"
	}
	state, err := LoadFeishuState()
	if err != nil {
		return nil, err
	}
	binding := BindingBySession(state, sid)
	if binding == nil || strings.TrimSpace(binding.ChatID) == "" {
		return map[string]any{"skipped": true}, nil
	}
	origin := strings.ToLower(strings.TrimSpace(binding.Origin))
	if origin != "session" && origin != "bridge" {
		return map[string]any{"skipped": true}, nil
	}
	card := BuildPanelReplyCard(userMessage, text)
	messageID, err := SendCard(profile, binding.ChatID, "", card, "")
	if err != nil {
		return nil, err
	}
	return map[string]any{"chatId": binding.ChatID, "messageId": messageID}, nil
}

func (d *Daemon) createGroup(ctx context.Context, sessionID, title, cwd, providerID, modelID, acpSessionID, acpSessionProvider, origin string) (map[string]any, error) {
	d.groupMu.Lock()
	defer d.groupMu.Unlock()
	connector, profile, err := d.feishuConnector()
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(sessionID) == "" {
		return nil, errors.New("session id is required")
	}
	state, err := LoadFeishuState()
	if err != nil {
		return nil, err
	}
	if existing := BindingBySession(state, sessionID); existing != nil {
		return map[string]any{
			"chatId":  existing.ChatID,
			"name":    existing.Name,
			"appLink": FeishuAppLink(existing.ChatID),
			"binding": existing,
		}, nil
	}
	owner := strings.TrimSpace(connector.Config["ownerOpenId"])
	if owner == "" {
		owner = strings.TrimSpace(state.OwnerOpenID)
	}
	if owner == "" {
		return nil, errors.New("Feishu account is not fully authorized (missing owner open_id)")
	}
	name := strings.TrimSpace(title)
	if name == "" {
		name = "OpenSider"
	}
	runes := []rune(name)
	if len(runes) > 60 {
		name = string(runes[:60])
	}
	chat, err := CreateChat(profile, name, owner)
	if err != nil {
		return nil, err
	}
	if err := AddChatManager(profile, chat.ID, owner); err != nil {
		log.Log("connectors: add group manager failed: " + err.Error())
	}
	bot := d.currentBot()
	if bot.OpenID == "" {
		if info, err := GetBotInfo(profile); err == nil {
			bot = info
			d.mu.Lock()
			d.bot = info
			d.mu.Unlock()
		}
	}
	binding := &FeishuBinding{
		ChatID:             chat.ID,
		Name:               name,
		SessionID:          sessionID,
		Origin:             strings.TrimSpace(origin),
		CanDissolve:        true,
		Cwd:                strings.TrimSpace(cwd),
		ProviderID:         strings.TrimSpace(providerID),
		ModelID:            strings.TrimSpace(modelID),
		ACPSessionID:       strings.TrimSpace(acpSessionID),
		ACPSessionProvider: strings.TrimSpace(acpSessionProvider),
		MemberCount:        1,
		Humans:             []string{owner},
		CreatedAt:          time.Now().UnixMilli(),
		UpdatedAt:          time.Now().UnixMilli(),
		MembersCheckedAt:   time.Now().UnixMilli(),
	}
	if binding.Origin == "" {
		binding.Origin = "session"
	}
	if members, err := ChatMembersList(profile, chat.ID); err == nil {
		binding.Humans = nil
		binding.HumanNames = make(map[string]string, len(members.Users))
		for _, u := range members.Users {
			binding.Humans = append(binding.Humans, u.ID)
			if name := strings.TrimSpace(u.Name); name != "" {
				binding.HumanNames[u.ID] = name
			}
		}
		binding.MemberCount = len(binding.Humans)
		for _, b := range members.Bots {
			binding.Bots = append(binding.Bots, b.ID)
		}
	}
	state.Bindings[chat.ID] = binding
	if err := SaveFeishuState(state); err != nil {
		return nil, err
	}
	d.appendBindingJournal(binding)
	d.broadcastEvent("feishu.binding", map[string]any{
		"chatId":    binding.ChatID,
		"sessionId": binding.SessionID,
		"binding":   binding,
		"created":   true,
	})
	welcomeText := "已连接 OpenSider。直接在这里发消息给我即可，我会把最终结果回复到这个群。"
	card := BuildMarkdownCard("已连接 OpenSider", welcomeText)
	if _, err := SendCard(profile, chat.ID, "", card, "group-welcome-"+chat.ID); err != nil {
		log.Log("connectors: group welcome failed: " + err.Error())
	}
	return map[string]any{
		"chatId":  chat.ID,
		"name":    name,
		"appLink": FeishuAppLink(chat.ID),
		"binding": binding,
	}, nil
}

func (d *Daemon) appendBindingJournal(binding *FeishuBinding) {
	if binding == nil || strings.TrimSpace(binding.SessionID) == "" {
		return
	}
	event := JournalEvent{
		Type:               "binding",
		SessionID:          binding.SessionID,
		ChatID:             binding.ChatID,
		ACPSessionID:       binding.ACPSessionID,
		ACPSessionProvider: binding.ACPSessionProvider,
		ProviderID:         binding.ProviderID,
		ModelID:            binding.ModelID,
		Cwd:                binding.Cwd,
		CreatedAt:          time.Now().Format(time.RFC3339),
	}
	_ = AppendJournal(binding.SessionID, event)
	d.broadcastEvent("feishu.binding", map[string]any{
		"chatId":    binding.ChatID,
		"sessionId": binding.SessionID,
		"binding":   binding,
	})
}

func (d *Daemon) appendJournalMessage(sessionID string, message JournalMessage) {
	if strings.TrimSpace(sessionID) == "" {
		return
	}
	event := JournalEvent{
		Type:        "message",
		ID:          message.ID,
		Role:        message.Role,
		Text:        message.Text,
		Attachments: message.Attachments,
		Sender:      message.Sender,
		Source:      message.Source,
		CreatedAt:   message.CreatedAt,
	}
	_ = AppendJournal(sessionID, event)
	d.broadcastEvent("feishu.message", map[string]any{
		"sessionId": sessionID,
		"message":   message,
		"revision":  d.conversationRevision(sessionID),
	})
}

func (d *Daemon) enqueueMainPrompt(text, messageID, providerID, modelID, cwd string, policies ...string) error {
	text = strings.TrimSpace(text)
	if text == "" {
		return errors.New("message text is required")
	}
	_, profile, err := d.feishuConnector()
	if err != nil {
		return err
	}
	state, err := LoadFeishuState()
	if err != nil {
		return err
	}
	connector, _ := d.store.Get(IDFeishu)
	owner := strings.TrimSpace(state.OwnerOpenID)
	if connector != nil {
		if configured := strings.TrimSpace(connector.Config["ownerOpenId"]); configured != "" {
			owner = configured
		}
	}
	if owner == "" {
		return errors.New("Feishu owner open_id is missing")
	}
	if messageID == "" {
		messageID = newID("local-")
	}
	allowed := map[string]bool{owner: true}
	message := JournalMessage{
		ID:        messageID,
		Role:      "user",
		Text:      text,
		Source:    "plugin",
		CreatedAt: time.Now().Format(time.RFC3339),
	}
	task := &chatTask{
		Kind:             "main",
		ChatID:           FeishuMainSessionID,
		ReplyChatID:      state.MainChatID,
		UserID:           owner,
		SessionID:        FeishuMainSessionID,
		MessageID:        messageID,
		UserText:         text,
		PromptText:       text,
		AlreadyJournaled: true,
		PanelOrigin:      true,
		Profile:          profile,
		ProviderID:       providerID,
		ModelID:          modelID,
		Cwd:              cwd,
		Allowed:          allowed,
	}
	d.mainMu.Lock()
	defer d.mainMu.Unlock()
	d.appendJournalMessage(FeishuMainSessionID, message)
	d.enqueueTaskLocked(task)
	return nil
}

func (d *Daemon) rewindMainSession(sessionID, fromMessageID string) (map[string]any, error) {
	if trimmed := strings.TrimSpace(sessionID); trimmed != "" && trimmed != FeishuMainSessionID {
		return nil, errors.New("only the Feishu main session supports rewind")
	}
	from := strings.TrimSpace(fromMessageID)
	if from == "" {
		return nil, errors.New("fromMessageId is required")
	}
	d.mainMu.Lock()
	defer d.mainMu.Unlock()
	for _, queued := range d.dropQueuedTasks(FeishuMainSessionID) {
		d.removeTaskReaction("", queued)
	}
	if active := d.cancelActiveTask(FeishuMainSessionID, true); active != nil {
		select {
		case <-active.done:
		case <-time.After(15 * time.Second):
			return nil, errors.New("timed out waiting for the running turn to stop")
		}
	}
	kept, err := RewindJournal(FeishuMainSessionID, from)
	if err != nil {
		return nil, err
	}
	state, err := LoadFeishuState()
	if err != nil {
		return nil, err
	}
	state.MainACPSessionID = ""
	state.MainACPSessionProvider = ""
	state.MainNeedsContext = BuildJournalContext(kept, "") != ""
	if err := SaveFeishuState(state); err != nil {
		return nil, err
	}
	payload := map[string]any{
		"sessionId":        FeishuMainSessionID,
		"fromMessageId":    from,
		"mainNeedsContext": state.MainNeedsContext,
	}
	d.broadcastEvent("feishu.mainRewound", payload)
	return payload, nil
}

func (d *Daemon) resolveAgentForChat(providerID, modelID string) (*detect.ResolvedAgent, string, string) {
	requested := strings.TrimSpace(providerID)
	disabled := disabledAgentIDs()
	resolve := func(id string) *detect.ResolvedAgent {
		id = strings.TrimSpace(id)
		if id == "" || disabled[id] {
			return nil
		}
		if resolved := detect.CachedResolved(id); resolved != nil {
			return resolved
		}
		return detect.ResolveProfile(id)
	}
	if requested != "" && !disabled[requested] {
		if resolved := resolve(requested); resolved != nil {
			return resolved, strings.TrimSpace(modelID), resolved.Profile.Name
		}
	}
	for _, profile := range detect.CatalogProfiles() {
		if disabled[profile.ID] {
			continue
		}
		if resolved := resolve(profile.ID); resolved != nil {
			chosenModel := strings.TrimSpace(modelID)
			if profile.ID != requested {
				chosenModel = ""
			}
			return resolved, chosenModel, resolved.Profile.Name
		}
	}
	return nil, "", ""
}

func feishuGroupPromptContext(task *chatTask, binding *FeishuBinding) string {
	if task == nil || task.Kind != "group" {
		return ""
	}
	chatID := strings.TrimSpace(task.ChatID)
	if chatID == "" {
		return ""
	}
	chatName := strings.TrimSpace(task.ChatName)
	if chatName == "" && binding != nil {
		chatName = strings.TrimSpace(binding.Name)
	}
	if chatName == "" {
		chatName = chatID
	}
	return fmt.Sprintf("[Current Feishu group chat]\n- chat_id: `%s`\n- chat_name: %s\nReferences like \"this group\", \"当前群\", \"这个群\", or \"本群\" mean this chat. Use this chat_id directly for group actions (such as dissolve, rename, or member lookup) and do not list unrelated groups or ask the user to choose one unless they explicitly mention another group.\n\n", chatID, chatName)
}

func (d *Daemon) processTask(task *chatTask) {
	if task == nil {
		return
	}
	if task.Kind == "group" {
		d.seedLegacyPanelHistory(task.SessionID)
	}
	taskCtx, active := d.beginActiveTaskFor(task.ChatID, task.SessionID, task.MessageID, d.ctx)
	defer d.endActiveTask(task.ChatID, active)
	_, profile, err := d.feishuConnector()
	if err != nil {
		// Panel-only conversations run without Feishu configured; only Feishu-bound
		// tasks need the connector.
		if task.Kind != "panel" {
			d.removeTaskReaction("", task)
			return
		}
		profile = ""
	}
	if task.Profile != "" {
		profile = task.Profile
	}

	// Group bindings may have been removed while queued.
	var bindingSnapshot *FeishuBinding
	var state *FeishuState
	switch task.Kind {
	case "group":
		state, _ = LoadFeishuState()
		bindingSnapshot = BindingBySession(state, task.SessionID)
		if bindingSnapshot == nil {
			d.removeTaskReaction(profile, task)
			return
		}
		task.ProviderID = firstNonEmpty(task.ProviderID, bindingSnapshot.ProviderID, bindingSnapshot.ACPSessionProvider)
		task.ModelID = firstNonEmpty(task.ModelID, bindingSnapshot.ModelID)
		if task.ModeID == "" {
			task.ModeID = bindingSnapshot.ModeID
		}
		if !task.PanelOrigin && task.Policy == "" {
			task.Policy = bindingSnapshot.Policy
		}
		if len(task.AvailableModes) == 0 {
			task.AvailableModes = cloneStringSlice(bindingSnapshot.AvailableModes)
		}
		task.Cwd = firstNonEmpty(task.Cwd, bindingSnapshot.Cwd)
	case "main":
		state, _ = LoadFeishuState()
		if state == nil {
			state = &FeishuState{Bindings: map[string]*FeishuBinding{}}
		}
		task.ProviderID = firstNonEmpty(task.ProviderID, state.MainProviderID, state.MainACPSessionProvider)
		task.ModelID = firstNonEmpty(task.ModelID, state.MainModelID)
		if task.ModeID == "" {
			task.ModeID = state.MainModeID
		}
		if !task.PanelOrigin && task.Policy == "" {
			task.Policy = state.MainPolicy
		}
		if len(task.AvailableModes) == 0 {
			task.AvailableModes = cloneStringSlice(state.MainAvailableModes)
		}
		task.Cwd = firstNonEmpty(task.Cwd, state.MainCwd)
	}

	sessionID := task.SessionID
	d.broadcastEvent("feishu.busy", map[string]any{"sessionId": sessionID, "busy": true, "revision": task.HistoryRevision})
	defer func() {
		payload := map[string]any{"sessionId": sessionID, "busy": false, "revision": task.HistoryRevision}
		if d.activeTaskSuperseded(active) {
			payload["superseded"] = true
		}
		d.broadcastEvent("feishu.busy", payload)
	}()

	// Download attachments and append the user message to the journal.
	attachments := task.Attachments
	if !task.PanelOrigin {
		attachments = d.downloadAttachments(profile, task)
	}
	task.Attachments = attachments
	userText := task.UserText
	if strings.TrimSpace(userText) == "" && len(attachments) > 0 {
		userText = "[附件]"
	}
	message := journalUser(task)
	if events, err := ReadJournal(task.SessionID); err == nil {
		for _, event := range events {
			if event.ID == task.MessageID {
				task.AlreadyJournaled = true
				break
			}
		}
	}
	if !task.AlreadyJournaled && !task.Channel {
		if task.Kind == "main" {
			message.Source = "feishu"
			d.appendJournalMessage(FeishuMainSessionID, message)
		} else {
			d.appendJournalMessage(task.SessionID, message)
		}
	}

	if !task.Channel {
		d.broadcastEvent("feishu.accepted", map[string]any{"sessionId": sessionID, "messageId": task.MessageID, "revision": task.HistoryRevision, "source": message.Source})
	}

	d.waitTaskReaction(task)
	if strings.TrimSpace(task.ReactionID) != "" {
		defer d.removeTaskReaction(profile, task)
	}
	if taskCtx.Err() != nil {
		return
	}

	agent, modelID, driverName := d.resolveAgentForChat(task.ProviderID, task.ModelID)
	if agent == nil {
		resultText := "执行失败：未找到可用的 Agent，请先在 OpenSider 中完成 Agent 连接。"
		d.finishTask(task, profile, resultText, agentrun.Result{Err: errors.New("no agent available")})
		return
	}
	if ts, err := detect.RecordAgentUsage(agent.Profile.ID, time.Now()); err == nil && ts > 0 {
		d.broadcastEvent("agent.usage", map[string]any{"id": agent.Profile.ID, "lastUsedAt": ts})
	}
	modelName := modelID
	if strings.EqualFold(modelName, "auto") {
		modelName = ""
	}
	userPrompt := strings.TrimSpace(task.PromptText)
	if len(attachments) > 0 {
		userPrompt += "\n\n[Attachments]\n"
		for _, item := range attachments {
			userPrompt += fmt.Sprintf("- %s (%s)\n", item.Path, item.Name)
		}
	}
	preamble := PromptPreamble(paths.RuntimeBinaryPath(), driverName, modelName)
	prompt := preamble + "\n\n" + feishuGroupPromptContext(task, bindingSnapshot) + userPrompt
	cwd := strings.TrimSpace(task.Cwd)
	if cwd == "" {
		cwd = paths.WorkspaceDir()
	}
	if cwd == "" {
		cwd = paths.Home()
	}
	if cwd == "" {
		cwd = "."
	}
	_ = os.MkdirAll(cwd, 0o755)
	acpSessionID := ""
	if task.Kind == "group" && bindingSnapshot != nil {
		if bindingSnapshot.ACPSessionID != "" && (bindingSnapshot.ACPSessionProvider == "" || bindingSnapshot.ACPSessionProvider == agent.Profile.ID) {
			acpSessionID = bindingSnapshot.ACPSessionID
		}
	} else if task.Kind == "main" && state != nil {
		if state.MainACPSessionID != "" && (state.MainACPSessionProvider == "" || state.MainACPSessionProvider == agent.Profile.ID) {
			acpSessionID = state.MainACPSessionID
		}
	}
	// A daemon turn must never load an ACP session that a panel Host may have advanced.
	// Rebuild from the ordered journal to make provider changes and load fallbacks deterministic.
	acpSessionID = ""
	optionValues := task.OptionValues
	if optionValues == nil && task.Kind == "main" && state != nil && len(state.MainOptionValues) > 0 {
		if strings.TrimSpace(modelID) == "" || strings.TrimSpace(modelID) == strings.TrimSpace(state.MainModelID) {
			optionValues = cloneStringMap(state.MainOptionValues)
		}
	} else if optionValues == nil && task.Kind == "group" && bindingSnapshot != nil && len(bindingSnapshot.OptionValues) > 0 {
		if strings.TrimSpace(modelID) == "" || strings.TrimSpace(modelID) == strings.TrimSpace(bindingSnapshot.ModelID) {
			optionValues = cloneStringMap(bindingSnapshot.OptionValues)
		}
	}
	if configSkill := SessionConfigSkill(paths.RuntimeBinaryPath(), sessionID, agent.Profile.ID, modelID, task.ModeID, task.Policy, task.AvailableModes, optionValues, !task.PanelOrigin); configSkill != "" {
		preamble = strings.TrimSpace(preamble + "\n\n" + configSkill)
		prompt = preamble + "\n\n" + feishuGroupPromptContext(task, bindingSnapshot) + userPrompt
	}
	injectedMainContext := false
	injectedGroupContext := false
	mainNoticeLastID := ""
	if task.Kind == "main" && acpSessionID == "" && state != nil {
		injectedMainContext = true
		if events, readErr := ReadJournal(FeishuMainSessionID); readErr == nil {
			mainNoticeLastID = latestMainNoticeID(events, task.MessageID)
			if contextText := BuildJournalContext(events, task.MessageID); contextText != "" {
				prompt = preamble + "\n\n[Restored conversation context — prior messages only. Do not mention this wrapper. Reply to the current user message below.]\n\n" + contextText + "\n\n" + feishuGroupPromptContext(task, bindingSnapshot) + userPrompt
			}
		}
	}
	if task.Kind == "group" && acpSessionID == "" && bindingSnapshot != nil {
		if events, readErr := ReadJournal(task.SessionID); readErr == nil {
			if contextText := BuildJournalContext(events, task.MessageID); contextText != "" {
				prompt = preamble + "\n\n[Restored conversation context — prior messages only. Do not mention this wrapper. Reply to the current user message below.]\n\n" + contextText + "\n\n" + feishuGroupPromptContext(task, bindingSnapshot) + userPrompt
				injectedGroupContext = true
			}
		}
	}
	if task.Kind == "panel" {
		if contextText := journalContextFor(task.SessionID, task.MessageID); contextText != "" {
			prompt = preamble + "\n\n[Restored conversation context — prior messages only. Do not mention this wrapper. Reply to the current user message below.]\n\n" + contextText + "\n\n" + userPrompt
		}
	}
	if task.Kind == "main" && !injectedMainContext && state != nil {
		if events, readErr := ReadJournal(FeishuMainSessionID); readErr == nil {
			if noticeText, lastID := collectMainNoticeContext(events, state.MainLastNoticeID, task.MessageID); noticeText != "" {
				mainNoticeLastID = lastID
				prompt = preamble + "\n\n[Task result notifications — sent to this chat since your last reply. Do not mention this wrapper. Use them as context when answering follow-up questions about those tasks.]\n\n" + noticeText + "\n\n" + userPrompt
			}
		}
	}
	if taskCtx.Err() != nil {
		return
	}
	interactive := d.makeInteractionHook(profile, task.ReplyChatID, task.UserID, sessionID, task.Allowed)
	permissionPolicy := task.Policy
	if task.PanelOrigin {
		permissionPolicy = ""
	}
	providerID := agent.Profile.ID
	controlEnv := map[string]string(nil)
	if d.sessionControlRoot != "" {
		controlEnv = map[string]string{"OPENSIDER_SESSION_CONTROL_DIR": d.sessionControlRoot}
	}
	artifactBefore := snapshotOutputs()
	result := agentrun.Run(taskCtx, agentrun.Options{
		ProviderID:       providerID,
		Agent:            agent,
		Cwd:              cwd,
		SessionID:        acpSessionID,
		ModelID:          modelID,
		OptionValues:     optionValues,
		Env:              controlEnv,
		Prompt:           prompt,
		Interactive:      interactive,
		PermissionPolicy: permissionPolicy,
		ModeID:           task.ModeID,
		OnUpdate: func(update map[string]any, _ string) {
			if update == nil || d.activeTaskSilent(active) {
				return
			}
			d.noteCommandToolCall(sessionID, update)
			d.broadcastEvent("feishu.update", map[string]any{
				"sessionId":          sessionID,
				"messageId":          task.MessageID,
				"assistantMessageId": feishuAssistantMessageID(task.MessageID),
				"modelId":            modelID,
				"update":             update,
				"revision":           task.HistoryRevision,
			})
		},
	})
	if d.activeTaskSilent(active) {
		return
	}
	if taskCtx.Err() == nil && d.activeConversationCount() == 1 {
		if items := changedOutputArtifacts(artifactBefore, snapshotOutputs()); len(items) > 0 {
			d.broadcastEvent("feishu.artifacts", map[string]any{"sessionId": sessionID, "items": items})
		}
	}
	d.finishTask(task, profile, "", result)
	if result.SessionID != "" && result.SessionID != acpSessionID && task.Kind != "panel" {
		d.updateChatSessionID(task, agent.Profile.ID, modelID, cwd, result.SessionID)
	}
	if result.SessionID != "" && task.Kind != "panel" {
		d.groupMu.Lock()
		if latest, loadErr := LoadFeishuState(); loadErr == nil {
			changed := false
			if injectedMainContext && latest.MainNeedsContext {
				latest.MainNeedsContext = false
				changed = true
			}
			if injectedGroupContext {
				if binding := BindingBySession(latest, task.SessionID); binding != nil && binding.NeedsContext {
					binding.NeedsContext = false
					changed = true
				}
			}
			if mainNoticeLastID != "" && result.Err == nil && latest.MainLastNoticeID != mainNoticeLastID {
				latest.MainLastNoticeID = mainNoticeLastID
				changed = true
			}
			if changed {
				_ = SaveFeishuState(latest)
			}
		}
		d.groupMu.Unlock()
	}
}

func journalContextFor(sessionID, untilMessageID string) string {
	events, err := ReadJournal(sessionID)
	if err != nil {
		return ""
	}
	return BuildJournalContext(events, untilMessageID)
}

func feishuAssistantMessageID(messageID string) string {
	return messageID + "-assistant"
}

func firstNonEmpty(values ...string) string {
	for _, value := range values {
		if strings.TrimSpace(value) != "" {
			return strings.TrimSpace(value)
		}
	}
	return ""
}

func (d *Daemon) downloadAttachments(profile string, task *chatTask) []JournalAttachment {
	if len(task.Media) == 0 {
		return nil
	}
	dir := filepath.Join(paths.ConnectorMediaDir(), sanitizeFileName(task.MessageID))
	var attachments []JournalAttachment
	seen := map[string]bool{}
	for idx, media := range task.Media {
		if seen[media.Key] || strings.TrimSpace(media.Key) == "" {
			continue
		}
		seen[media.Key] = true
		filename := sanitizeFileName(media.Name)
		if filename == "attachment" || filename == "" {
			filename = fmt.Sprintf("%s-%d", media.Kind, idx+1)
		}
		path, err := DownloadResource(profile, task.MessageID, media.Key, media.Kind, dir, filename)
		if err != nil {
			log.Log("connectors: download attachment failed: " + err.Error())
			continue
		}
		attachments = append(attachments, JournalAttachment{Name: filepath.Base(path), Path: path})
	}
	return attachments
}

func (d *Daemon) finishTask(task *chatTask, profile, forcedText string, result agentrun.Result) {
	finalText := strings.TrimSpace(forcedText)
	if finalText == "" {
		finalText = strings.TrimSpace(result.FinalText)
	}
	if finalText == "" {
		if result.Err != nil {
			if errors.Is(result.Err, context.Canceled) {
				finalText = "已停止本轮执行"
			} else {
				finalText = "执行失败：" + result.Err.Error()
			}
		} else {
			finalText = "（没有返回内容）"
		}
	}
	display := finalText
	if runes := []rune(display); len(runes) > 12000 {
		display = string(runes[:12000]) + "\n\n…（内容过长，已截断）"
	}
	completedAt := time.Now()
	assistant := JournalMessage{
		ID:        feishuAssistantMessageID(task.MessageID),
		Role:      "assistant",
		Text:      display,
		Source:    "feishu",
		CreatedAt: completedAt.Format(time.RFC3339),
	}
	if task.PanelOrigin {
		assistant.Source = "plugin"
	}
	d.appendJournalMessage(task.SessionID, assistant)
	d.markBindingCompleted(task.SessionID, completedAt.UnixMilli())
	card := BuildReplyCard(display)
	if task.PanelOrigin {
		card = BuildPanelReplyCard(task.UserText, display)
	}
	// Panel-only conversations have no Feishu target; the answer lives in the journal and is
	// delivered to the panel through the journal message event.
	if strings.TrimSpace(task.ReplyChatID) == "" && strings.TrimSpace(profile) == "" {
		return
	}
	var sendErr error
	sent := false
	if task.ReplyToMessage && strings.TrimSpace(task.MessageID) != "" {
		_, sendErr = SendReplyCard(profile, task.MessageID, card, "result-"+task.MessageID)
		if sendErr == nil {
			sent = true
		} else {
			log.Log("connectors: quoted reply failed, falling back to send: " + sendErr.Error())
			sendErr = nil
		}
	}
	if !sent {
		if task.Kind == "main" {
			_, sendErr = SendCard(profile, task.ReplyChatID, task.UserID, card, "result-"+task.MessageID)
		} else if strings.TrimSpace(task.ReplyChatID) != "" {
			_, sendErr = SendCard(profile, task.ReplyChatID, "", card, "result-"+task.MessageID)
		}
	}
	if sendErr != nil {
		log.Log("connectors: send result failed: " + sendErr.Error())
	}
}

func (d *Daemon) markBindingCompleted(sessionID string, completedAt int64) {
	sessionID = strings.TrimSpace(sessionID)
	if sessionID == "" || sessionID == FeishuMainSessionID {
		return
	}
	d.groupMu.Lock()
	defer d.groupMu.Unlock()
	state, err := LoadFeishuState()
	if err != nil {
		return
	}
	binding := BindingBySession(state, sessionID)
	if binding == nil {
		return
	}
	if completedAt > binding.LastCompletedAt {
		binding.LastCompletedAt = completedAt
	}
	if err := SaveFeishuState(state); err != nil {
		return
	}
	d.broadcastEvent("feishu.binding", map[string]any{
		"chatId":    binding.ChatID,
		"sessionId": binding.SessionID,
		"binding":   binding,
	})
}

func (d *Daemon) updateChatSessionID(task *chatTask, providerID, modelID, cwd, acpSessionID string) {
	if task == nil || task.Kind == "panel" {
		return
	}
	d.groupMu.Lock()
	defer d.groupMu.Unlock()
	state, err := LoadFeishuState()
	if err != nil {
		return
	}
	if task.Kind == "main" {
		if state.MainProviderID != "" && state.MainProviderID != providerID {
			return
		}
		if state.MainACPSessionID == acpSessionID && state.MainACPSessionProvider == providerID {
			return
		}
		state.MainACPSessionID = acpSessionID
		state.MainACPSessionProvider = providerID
		if state.MainProviderID == "" {
			state.MainProviderID = providerID
		}
		if state.MainModelID == "" && modelID != "" {
			state.MainModelID = modelID
		}
		if state.MainCwd == "" && cwd != "" {
			state.MainCwd = cwd
		}
		_ = SaveFeishuState(state)
		event := JournalEvent{
			Type:               "binding",
			SessionID:          FeishuMainSessionID,
			ACPSessionID:       acpSessionID,
			ACPSessionProvider: providerID,
			ProviderID:         providerID,
			ModelID:            modelID,
			Cwd:                cwd,
			CreatedAt:          time.Now().Format(time.RFC3339),
		}
		_ = AppendJournal(FeishuMainSessionID, event)
		return
	}
	binding := BindingBySession(state, task.SessionID)
	if binding == nil {
		return
	}
	if binding.ProviderID != "" && binding.ProviderID != providerID {
		return
	}
	if binding.ACPSessionID == acpSessionID && binding.ProviderID == providerID {
		return
	}
	binding.ACPSessionID = acpSessionID
	binding.ACPSessionProvider = providerID
	if binding.ProviderID == "" {
		binding.ProviderID = providerID
	}
	if binding.ModelID == "" && modelID != "" {
		binding.ModelID = modelID
	}
	if binding.Cwd == "" && cwd != "" {
		binding.Cwd = cwd
	}
	binding.UpdatedAt = time.Now().UnixMilli()
	if err := SaveFeishuState(state); err != nil {
		return
	}
	d.appendBindingJournal(binding)
}
