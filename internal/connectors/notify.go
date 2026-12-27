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
		Source:    "feishu",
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
