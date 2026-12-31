package connectors

import (
	"fmt"
	"math"
	"strings"
	"time"
)

// CronNotification carries one scheduled-task run's result and context for its
// Feishu card. Schedule is already rendered as human-readable copy by the
// automation package so connectors stays free of automation internals.
type CronNotification struct {
	TaskName     string
	OK           bool
	Summary      string
	ErrorText    string
	Schedule     string
	StartedAt    int64
	Duration     int64
	DisableBot   bool
	GroupChatIDs []string
}

// BuildCronResultCard builds the Feishu card for one scheduled-task run.
func BuildCronResultCard(notice CronNotification) map[string]any {
	status := "成功"
	body := strings.TrimSpace(notice.Summary)
	if !notice.OK {
		status = "失败"
		if strings.TrimSpace(notice.ErrorText) != "" {
			body = strings.TrimSpace(notice.ErrorText)
		}
	}
	if body == "" {
		body = "（没有返回内容）"
	}
	if runes := []rune(body); len(runes) > 800 {
		body = string(runes[:800]) + "…"
	}
	name := strings.TrimSpace(notice.TaskName)
	if name == "" {
		name = "定时任务"
	}
	schedule := strings.TrimSpace(notice.Schedule)
	if schedule == "" {
		schedule = "—"
	}
	header := "**执行周期：** " + schedule + "\n" +
		"**开始时间：** " + formatCronStart(notice.StartedAt) + "\n" +
		"**本次耗时：** " + formatCronDuration(notice.Duration) + "\n" +
		"**状态：** " + status
	text := header + "\n\n" + body + "\n\n打开 OpenSider 查看完整结果。"
	return BuildMarkdownCard("⏰ "+name, text)
}

// NotifyCronResult sends a Feishu notification for a scheduled task run when Feishu is enabled.
// The private bot notification keeps the existing main-journal notification; selected groups
// receive the same result card without polluting the main session journal.
func NotifyCronResult(notice CronNotification) error {
	store := NewStore()
	connector, err := store.Get(IDFeishu)
	if err != nil || !connector.Enabled || !store.IsConfigured(*connector) {
		return nil
	}
	profile := strings.TrimSpace(connector.Config["profile"])
	if profile == "" {
		return nil
	}
	state, _ := LoadFeishuState()
	owner := strings.TrimSpace(connector.Config["ownerOpenId"])
	if owner == "" && state != nil {
		owner = strings.TrimSpace(state.OwnerOpenID)
	}
	name := strings.TrimSpace(notice.TaskName)
	if name == "" {
		name = "定时任务"
	}
	status := "成功"
	body := strings.TrimSpace(notice.Summary)
	if !notice.OK {
		status = "失败"
		if strings.TrimSpace(notice.ErrorText) != "" {
			body = strings.TrimSpace(notice.ErrorText)
		}
	}
	if body == "" {
		body = "（没有返回内容）"
	}
	if runes := []rune(body); len(runes) > 800 {
		body = string(runes[:800]) + "…"
	}
	card := BuildCronResultCard(notice)
	groups := uniqueGroupChatIDs(notice.GroupChatIDs)
	if notice.DisableBot && len(groups) == 0 {
		return nil
	}
	var firstErr error
	chatID := ""
	if state != nil {
		chatID = state.MainChatID
	}
	botSent := false
	if !notice.DisableBot && owner != "" {
		if _, sendErr := SendCard(profile, chatID, owner, card, newID("cron-")); sendErr != nil {
			firstErr = sendErr
		} else {
			botSent = true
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
		}
	}
	for _, groupChatID := range groups {
		if botSent && groupChatID == chatID {
			continue
		}
		if _, sendErr := SendCard(profile, groupChatID, "", card, newID("cron-group-")); sendErr != nil && firstErr == nil {
			firstErr = sendErr
		}
	}
	return firstErr
}

func uniqueGroupChatIDs(ids []string) []string {
	out := make([]string, 0, len(ids))
	seen := map[string]bool{}
	for _, id := range ids {
		id = strings.TrimSpace(id)
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		out = append(out, id)
	}
	return out
}

func formatCronStart(ms int64) string {
	if ms <= 0 {
		return "—"
	}
	return time.UnixMilli(ms).In(time.Local).Format("2006-01-02 15:04:05")
}

func formatCronDuration(ms int64) string {
	if ms < 0 {
		ms = 0
	}
	if ms < 60_000 {
		return fmt.Sprintf("%.1f 秒", float64(ms)/1000)
	}
	totalSeconds := int64(math.Round(float64(ms) / 1000))
	minutes := totalSeconds / 60
	seconds := totalSeconds % 60
	if minutes < 60 {
		if seconds == 0 {
			return fmt.Sprintf("%d 分钟", minutes)
		}
		return fmt.Sprintf("%d 分 %d 秒", minutes, seconds)
	}
	hours := minutes / 60
	minutes %= 60
	switch {
	case minutes == 0 && seconds == 0:
		return fmt.Sprintf("%d 小时", hours)
	case seconds == 0:
		return fmt.Sprintf("%d 小时 %d 分钟", hours, minutes)
	default:
		return fmt.Sprintf("%d 小时 %d 分 %d 秒", hours, minutes, seconds)
	}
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
