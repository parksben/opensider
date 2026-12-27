package connectors

import (
	"strings"
	"time"
)

// NotifyCronResult sends a private Feishu notification for a scheduled task run when Feishu is enabled.
func NotifyCronResult(taskName string, ok bool, summary, errText string) error {
	store := NewStore()
	connector, err := store.Get(IDFeishu)
	if err != nil || !connector.Enabled || !store.IsConfigured(*connector) {
		return nil
	}
	profile := strings.TrimSpace(connector.Config["profile"])
	owner := strings.TrimSpace(connector.Config["ownerOpenId"])
	state, _ := LoadFeishuState()
	if owner == "" && state != nil {
		owner = strings.TrimSpace(state.OwnerOpenID)
	}
	if profile == "" || owner == "" {
		return nil
	}
	status := "成功"
	body := strings.TrimSpace(summary)
	if !ok {
		status = "失败"
		if strings.TrimSpace(errText) != "" {
			body = strings.TrimSpace(errText)
		}
	}
	if body == "" {
		body = "（没有返回内容）"
	}
	if runes := []rune(body); len(runes) > 800 {
		body = string(runes[:800]) + "…"
	}
	name := strings.TrimSpace(taskName)
	if name == "" {
		name = "定时任务"
	}
	text := "**状态：** " + status + "\n\n" + body + "\n\n打开 OpenSider 查看完整结果。"
	card := BuildMarkdownCard("定时任务："+name, text)
	chatID := ""
	if state != nil {
		chatID = state.MainChatID
	}
	if _, err := SendCard(profile, chatID, owner, card, newID("cron-")); err != nil {
		return err
	}
	message := JournalMessage{
		ID:        newID("cron-msg-"),
		Role:      "assistant",
		Text:      "定时任务「" + name + "」执行" + status + "：" + body,
		Source:    "notification",
		CreatedAt: time.Now().Format(time.RFC3339),
	}
	_ = AppendJournal(FeishuMainSessionID, JournalEvent{
		Type:      "message",
		ID:        message.ID,
		Role:      message.Role,
		Text:      message.Text,
		Source:    message.Source,
		CreatedAt: message.CreatedAt,
	})
	return nil
}

const (
	mainNoticeMaxChars     = 6000
	mainNoticeMessageChars = 2000
)

func isMainNoticeEvent(event JournalEvent) bool {
	if event.Type != "message" || strings.TrimSpace(event.Text) == "" {
		return false
	}
	return event.Source == "notification" || strings.HasPrefix(event.ID, "cron-msg-")
}

func latestMainNoticeID(events []JournalEvent, excludeMessageID string) string {
	exclude := strings.TrimSpace(excludeMessageID)
	latest := ""
	for _, event := range events {
		if !isMainNoticeEvent(event) {
			continue
		}
		if exclude != "" && (event.ID == exclude || event.ID == exclude+"-assistant") {
			continue
		}
		latest = event.ID
	}
	return latest
}

func collectMainNoticeContext(events []JournalEvent, lastNoticeID, excludeMessageID string) (string, string) {
	start := 0
	last := strings.TrimSpace(lastNoticeID)
	if last != "" {
		for index, event := range events {
			if event.Type == "message" && event.ID == last {
				start = index + 1
				break
			}
		}
	}
	exclude := strings.TrimSpace(excludeMessageID)
	var blocks []string
	latest := ""
	for _, event := range events[start:] {
		if !isMainNoticeEvent(event) {
			continue
		}
		if exclude != "" && (event.ID == exclude || event.ID == exclude+"-assistant") {
			continue
		}
		text := strings.TrimSpace(event.Text)
		if text == "" {
			continue
		}
		blocks = append(blocks, "- "+truncateRunes(text, mainNoticeMessageChars))
		latest = event.ID
	}
	if latest == "" {
		return "", ""
	}
	kept := make([]string, 0, len(blocks))
	used := 0
	for index := len(blocks) - 1; index >= 0; index-- {
		block := blocks[index]
		extra := 0
		if len(kept) > 0 {
			extra = 2
		}
		if len(kept) > 0 && used+extra+len(block) > mainNoticeMaxChars {
			break
		}
		kept = append(kept, block)
		used += extra + len(block)
	}
	for left, right := 0, len(kept)-1; left < right; left, right = left+1, right-1 {
		kept[left], kept[right] = kept[right], kept[left]
	}
	return strings.Join(kept, "\n\n"), latest
}
