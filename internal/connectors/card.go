package connectors

import (
	"encoding/json"
	"fmt"
	"strings"
)

type CardOption struct {
	ID          string
	Label       string
	Description string
	Kind        string
}

type CardQuestion struct {
	ID            string
	Prompt        string
	Options       []CardOption
	AllowMultiple bool
}

type InteractionCard struct {
	ID          string
	Kind        string // ask_question | permission | plan
	Title       string
	Intro       string
	Questions   []CardQuestion
	Options     []CardOption
	Plan        string
	AllowCancel bool
}

type CardAction struct {
	EventID       string
	MessageID     string
	ChatID        string
	OperatorID    string
	Token         string
	ActionTag     string
	ActionName    string
	InteractionID string
	Kind          string
	Action        string
	QuestionID    string
	OptionID      string
	Options       []string
	Form          map[string]any
	Raw           map[string]any
}

func plainText(text string) map[string]any {
	return map[string]any{"tag": "plain_text", "content": text}
}

func markdownBlock(text string) map[string]any {
	return map[string]any{"tag": "markdown", "content": text}
}

func cardWith(header, template string, elements []any) map[string]any {
	card := map[string]any{
		"schema": "2.0",
		"body": map[string]any{
			"elements": elements,
		},
	}
	if header != "" {
		card["header"] = map[string]any{
			"title":    plainText(header),
			"template": template,
		}
	}
	return card
}

func BuildMarkdownCard(title, markdown string) map[string]any {
	elements := []any{markdownBlock(markdown)}
	return cardWith(title, "blue", elements)
}

func BuildReplyCard(markdown string) map[string]any {
	return cardWith("", "blue", []any{markdownBlock(markdown)})
}

const (
	panelUserMessageMaxRunes = 1200
	panelReplyMaxRunes       = 12000
)

func truncateCardRunes(text string, max int) string {
	runes := []rune(text)
	if len(runes) <= max {
		return text
	}
	return string(runes[:max]) + "…"
}

func panelUserMessageText(raw string) string {
	text := strings.ReplaceAll(raw, "\r\n", "\n")
	text = strings.ReplaceAll(text, "\r", "\n")
	text = strings.TrimSpace(text)
	if text == "" {
		return "（空消息）"
	}
	// Keep raw user text inside a single readable block and avoid markdown syntax
	// in the message changing the card structure.
	replacer := strings.NewReplacer(
		"\\", "\\\\",
		"`", "\\`",
		"*", "\\*",
		"_", "\\_",
		"~", "\\~",
		"[", "\\[",
		"]", "\\]",
		"#", "\\#",
	)
	text = replacer.Replace(text)
	return truncateCardRunes(text, panelUserMessageMaxRunes)
}

// BuildPanelReplyCard renders a reply for a message sent from the OpenSider UI:
// the user message uses a lightweight quote-style left rule and colored prefix
// above the agent conclusion, instead of Feishu's native reply/reference styling.
func BuildPanelReplyCard(userMessage, markdown string) map[string]any {
	userBlock := map[string]any{
		"tag":       "column_set",
		"flex_mode": "stretch",
		"columns": []any{
			map[string]any{
				"tag":              "column",
				"width":            "4px",
				"background_style": "blue",
				"vertical_align":   "top",
				"elements": []any{
					markdownBlock(" "),
				},
			},
			map[string]any{
				"tag":            "column",
				"width":          "weighted",
				"weight":         1,
				"padding":        "0px 0px 0px 8px",
				"vertical_align": "top",
				"elements": []any{
					markdownBlock("<font color='blue'>**用户消息：**</font> " + panelUserMessageText(userMessage)),
				},
			},
		},
	}
	reply := truncateCardRunes(strings.TrimSpace(markdown), panelReplyMaxRunes)
	return cardWith("", "blue", []any{userBlock, markdownBlock(reply)})
}

func BuildResolvedCard(title, summary string) map[string]any {
	return cardWith(title, "grey", []any{markdownBlock(summary)})
}

func callbackValue(spec InteractionCard, action string, questionID, optionID string) map[string]any {
	return map[string]any{
		"interaction_id": spec.ID,
		"v":              1,
		"kind":           spec.Kind,
		"action":         action,
		"question_id":    questionID,
		"option_id":      optionID,
	}
}

func callbackButton(label, buttonType string, value map[string]any) map[string]any {
	if buttonType == "" {
		buttonType = "default"
	}
	return map[string]any{
		"tag":  "button",
		"text": plainText(label),
		"type": buttonType,
		"behaviors": []any{
			map[string]any{"type": "callback", "value": value},
		},
	}
}

func interactionTitle(spec InteractionCard) string {
	if strings.TrimSpace(spec.Title) != "" {
		return spec.Title
	}
	switch spec.Kind {
	case "ask_question":
		return "需要你的选择"
	case "permission":
		return "需要你的授权"
	case "plan":
		return "计划确认"
	default:
		return "OpenSider"
	}
}

func BuildInteractionCard(spec InteractionCard) map[string]any {
	title := interactionTitle(spec)
	var elements []any
	if strings.TrimSpace(spec.Intro) != "" {
		elements = append(elements, markdownBlock(spec.Intro))
	}
	switch spec.Kind {
	case "ask_question":
		elements = append(elements, buildQuestionElements(spec)...)
	case "permission":
		elements = append(elements, buildPermissionElements(spec)...)
	case "plan":
		elements = append(elements, buildPlanElements(spec)...)
	default:
		elements = append(elements, markdownBlock("Unsupported interaction"))
	}
	if spec.AllowCancel && !usesInlineQuestionButtons(spec) && spec.Kind != "plan" {
		elements = append(elements, callbackButton("取消", "default", callbackValue(spec, "cancel", "", "")))
	}
	return cardWith(title, "blue", elements)
}

func usesInlineQuestionButtons(spec InteractionCard) bool {
	return spec.Kind == "ask_question" && len(spec.Questions) == 1 &&
		!spec.Questions[0].AllowMultiple && len(spec.Questions[0].Options) <= 5
}

func buildQuestionElements(spec InteractionCard) []any {
	if usesInlineQuestionButtons(spec) {
		q := spec.Questions[0]
		elements := []any{markdownBlock("**" + q.Prompt + "**")}
		for _, opt := range q.Options {
			label := opt.Label
			if strings.TrimSpace(opt.Description) != "" {
				label += " — " + opt.Description
			}
			elements = append(elements, callbackButton(label, "default",
				callbackValue(spec, "answer", q.ID, opt.ID)))
		}
		return elements
	}
	var formElements []any
	formName := "interaction_" + safeCardName(spec.ID)
	for idx, q := range spec.Questions {
		options := make([]any, 0, len(q.Options))
		for _, opt := range q.Options {
			label := opt.Label
			if strings.TrimSpace(opt.Description) != "" {
				label += " — " + opt.Description
			}
			options = append(options, map[string]any{"text": plainText(label), "value": opt.ID})
		}
		formElements = append(formElements, markdownBlock(fmt.Sprintf("**%d. %s**", idx+1, q.Prompt)))
		formElements = append(formElements, questionSelect(q, fmt.Sprintf("q_%d", idx), options))
	}
	formElements = append(formElements, map[string]any{
		"tag":              "button",
		"name":             "submit",
		"text":             plainText("提交"),
		"type":             "primary",
		"form_action_type": "submit",
	})
	return []any{map[string]any{
		"tag":      "form",
		"name":     formName,
		"elements": formElements,
	}}
}

func questionSelect(q CardQuestion, name string, options []any) map[string]any {
	if q.AllowMultiple {
		return map[string]any{
			"tag":         "multi_select_static",
			"name":        name,
			"placeholder": plainText("请选择"),
			"options":     options,
			"required":    true,
			"width":       "fill",
		}
	}
	return map[string]any{
		"tag":         "select_static",
		"name":        name,
		"placeholder": plainText("请选择"),
		"options":     options,
		"required":    true,
		"width":       "fill",
	}
}

func buildPermissionElements(spec InteractionCard) []any {
	var elements []any
	for _, opt := range spec.Options {
		label := opt.Label
		if strings.TrimSpace(opt.Description) != "" {
			label += " — " + opt.Description
		}
		buttonType := "default"
		if strings.Contains(opt.Kind, "allow") && strings.Contains(opt.Kind, "once") {
			buttonType = "primary"
		}
		elements = append(elements, callbackButton(label, buttonType,
			callbackValue(spec, "select", "", opt.ID)))
	}
	return elements
}

func buildPlanElements(spec InteractionCard) []any {
	plan := strings.TrimSpace(spec.Plan)
	if plan == "" {
		plan = "_Empty plan_"
	}
	elements := []any{markdownBlock(plan)}
	accept := callbackButton("接受", "primary", callbackValue(spec, "accept", "", ""))
	reject := callbackButton("拒绝", "default", callbackValue(spec, "reject", "", ""))
	elements = append(elements, map[string]any{
		"tag": "column_set",
		"columns": []any{
			map[string]any{"tag": "column", "width": "auto", "elements": []any{accept}},
			map[string]any{"tag": "column", "width": "auto", "elements": []any{reject}},
		},
	})
	return elements
}

func safeCardName(value string) string {
	var b strings.Builder
	for _, r := range value {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '_' {
			b.WriteRune(r)
		}
	}
	if b.Len() == 0 {
		return "x"
	}
	return b.String()
}

func ParseCardAction(event map[string]any) (CardAction, error) {
	action := CardAction{
		EventID:    str(event["event_id"]),
		MessageID:  str(event["message_id"]),
		ChatID:     str(event["chat_id"]),
		OperatorID: str(event["operator_id"]),
		Token:      str(event["token"]),
		ActionTag:  str(event["action_tag"]),
		ActionName: str(event["action_name"]),
		Raw:        event,
	}
	if raw := str(event["action_value"]); strings.TrimSpace(raw) != "" {
		var payload map[string]any
		if err := json.Unmarshal([]byte(raw), &payload); err != nil {
			return action, fmt.Errorf("decode action_value: %w", err)
		}
		action.InteractionID = str(payload["interaction_id"])
		action.Kind = str(payload["kind"])
		action.Action = str(payload["action"])
		action.QuestionID = str(payload["question_id"])
		action.OptionID = str(payload["option_id"])
	}
	if raw := str(event["form_value"]); strings.TrimSpace(raw) != "" {
		var form map[string]any
		if err := json.Unmarshal([]byte(raw), &form); err != nil {
			return action, fmt.Errorf("decode form_value: %w", err)
		}
		action.Form = form
		action.Action = "submit"
	}
	if raw := str(event["option"]); action.Action == "" && raw != "" {
		action.OptionID = raw
		action.Action = "select"
	}
	if raw := str(event["options"]); action.Action == "" && raw != "" {
		for _, part := range strings.Split(raw, ",") {
			if trimmed := strings.TrimSpace(part); trimmed != "" {
				action.Options = append(action.Options, trimmed)
			}
		}
		if len(action.Options) > 0 {
			action.Action = "select"
		}
	}
	if action.Action == "" {
		action.Action = strings.ToLower(action.ActionTag)
	}
	return action, nil
}

func FormValues(action CardAction) map[int][]string {
	out := map[int][]string{}
	for key, value := range action.Form {
		if !strings.HasPrefix(key, "q_") {
			continue
		}
		var idx int
		if _, err := fmt.Sscanf(key, "q_%d", &idx); err != nil {
			continue
		}
		switch typed := value.(type) {
		case string:
			if typed != "" {
				out[idx] = []string{typed}
			}
		case []any:
			var values []string
			for _, item := range typed {
				if s := str(item); s != "" {
					values = append(values, s)
				}
			}
			out[idx] = values
		case []string:
			out[idx] = typed
		}
	}
	return out
}

func str(value any) string {
	if value == nil {
		return ""
	}
	if s, ok := value.(string); ok {
		return s
	}
	return fmt.Sprint(value)
}

func mapSlice(value any) []map[string]any {
	items, ok := value.([]any)
	if !ok {
		return nil
	}
	out := make([]map[string]any, 0, len(items))
	for _, item := range items {
		if entry, ok := item.(map[string]any); ok {
			out = append(out, entry)
		}
	}
	return out
}
