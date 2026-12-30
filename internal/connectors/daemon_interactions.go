package connectors

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/parksben/opensider/internal/agentrun"
	"github.com/parksben/opensider/internal/log"
)

const interactionTTL = 10 * time.Minute

type pendingInteraction struct {
	ID        string
	Kind      string
	Profile   string
	ChatID    string
	SessionID string
	MessageID string
	Spec      InteractionCard
	Questions []CardQuestion
	Options   map[string]CardOption
	Allowed   map[string]bool
	ExpiresAt time.Time
	ch        chan any
	once      sync.Once
}

func (d *Daemon) makeInteractionHook(profile, chatID, userID, sessionID string, allowed map[string]bool) agentrun.InteractionHook {
	allowedCopy := map[string]bool{}
	for k, v := range allowed {
		allowedCopy[k] = v
	}
	return func(ctx context.Context, kind string, params map[string]any) (any, error) {
		spec, questions, options, err := buildInteractionSpec(kind, params)
		if err != nil {
			return nil, err
		}
		id := newID("int-")
		spec.ID = id
		expiresAt := time.Now().Add(interactionTTL)
		pending := &pendingInteraction{
			ID:        id,
			Kind:      kind,
			Profile:   profile,
			ChatID:    chatID,
			SessionID: sessionID,
			Spec:      spec,
			Questions: questions,
			Options:   options,
			Allowed:   allowedCopy,
			ExpiresAt: expiresAt,
			ch:        make(chan any, 1),
		}
		d.pendingMu.Lock()
		d.pending[id] = pending
		d.pendingMu.Unlock()
		// Panel-only turns have no Feishu chat: the interaction is published to the panel
		// snapshot and answered through feishu.interactionReply.
		if strings.TrimSpace(profile) != "" && strings.TrimSpace(chatID) != "" {
			card := BuildInteractionCard(spec)
			messageID, err := SendCard(profile, chatID, userID, card, "interaction-"+id)
			if err != nil {
				d.removePending(pending)
				return nil, err
			}
			d.pendingMu.Lock()
			pending.MessageID = messageID
			if messageID != "" {
				d.pendingByMessage[messageID] = id
			}
			d.pendingMu.Unlock()
		}
		d.publishInteraction(pending, false, "")
		timer := time.NewTimer(time.Until(expiresAt))
		defer timer.Stop()
		select {
		case value := <-pending.ch:
			return value, nil
		case <-ctx.Done():
			d.resolveInteraction(pending, map[string]any{"outcome": map[string]any{"outcome": "cancelled"}}, "已取消", "")
			return nil, ctx.Err()
		case <-timer.C:
			d.resolveInteraction(pending, map[string]any{"outcome": map[string]any{"outcome": "cancelled"}}, "已过期", "")
			return nil, errors.New("interaction timed out")
		}
	}
}

func (d *Daemon) removePending(p *pendingInteraction) {
	if p == nil {
		return
	}
	d.pendingMu.Lock()
	if cur := d.pending[p.ID]; cur == p {
		delete(d.pending, p.ID)
	}
	if p.MessageID != "" && d.pendingByMessage[p.MessageID] == p.ID {
		delete(d.pendingByMessage, p.MessageID)
	}
	d.pendingMu.Unlock()
}

func buildInteractionSpec(kind string, params map[string]any) (InteractionCard, []CardQuestion, map[string]CardOption, error) {
	switch kind {
	case "permission":
		spec := InteractionCard{Kind: "permission", Title: "需要你的授权", AllowCancel: true}
		if toolCall, ok := params["toolCall"].(map[string]any); ok {
			spec.Intro = strings.TrimSpace(str(toolCall["title"]))
		}
		if spec.Intro == "" {
			spec.Intro = strings.TrimSpace(str(params["title"]))
		}
		options := map[string]CardOption{}
		for _, item := range mapSlice(params["options"]) {
			id := firstString(item, "optionId", "id")
			if id == "" {
				continue
			}
			label := firstString(item, "name", "label")
			if label == "" {
				label = id
			}
			option := CardOption{ID: id, Label: label, Kind: firstString(item, "kind")}
			spec.Options = append(spec.Options, option)
			options[id] = option
		}
		if len(spec.Options) == 0 {
			return spec, nil, nil, errors.New("permission request has no options")
		}
		return spec, nil, options, nil
	case "ask_question":
		spec := InteractionCard{Kind: "ask_question", Title: strings.TrimSpace(str(params["title"])), AllowCancel: true}
		if spec.Title == "" {
			spec.Title = "需要你的选择"
		}
		var questions []CardQuestion
		for _, item := range mapSlice(params["questions"]) {
			qid := firstString(item, "id")
			prompt := firstString(item, "prompt", "question")
			if qid == "" || prompt == "" {
				continue
			}
			question := CardQuestion{ID: qid, Prompt: prompt, AllowMultiple: boolValue(item["allowMultiple"])}
			for _, opt := range mapSlice(item["options"]) {
				oid := firstString(opt, "id", "optionId")
				if oid == "" {
					continue
				}
				label := firstString(opt, "label", "name")
				if label == "" {
					label = oid
				}
				question.Options = append(question.Options, CardOption{
					ID:          oid,
					Label:       label,
					Description: firstString(opt, "description"),
				})
			}
			if len(question.Options) == 0 {
				continue
			}
			questions = append(questions, question)
		}
		if len(questions) == 0 {
			return spec, nil, nil, errors.New("question request has no questions")
		}
		spec.Questions = questions
		return spec, questions, nil, nil
	case "plan":
		spec := InteractionCard{Kind: "plan", Title: "计划确认"}
		name := strings.TrimSpace(str(params["name"]))
		overview := strings.TrimSpace(str(params["overview"]))
		plan := strings.TrimSpace(str(params["plan"]))
		if name != "" {
			spec.Title = "计划确认：" + name
		}
		if overview != "" {
			spec.Intro = overview
		}
		spec.Plan = plan
		if spec.Plan == "" {
			spec.Plan = overview
		}
		if strings.TrimSpace(spec.Plan) == "" {
			return spec, nil, nil, errors.New("plan prompt is empty")
		}
		return spec, nil, nil, nil
	default:
		return InteractionCard{}, nil, nil, fmt.Errorf("unsupported interaction kind %q", kind)
	}
}

func (d *Daemon) handleCardActionEvent(event map[string]any) {
	action, err := ParseCardAction(event)
	if err != nil {
		log.Log("connectors: parse card action failed: " + err.Error())
		return
	}
	if action.EventID != "" && MarkProcessed("card:"+action.EventID) {
		return
	}
	d.pendingMu.Lock()
	var pending *pendingInteraction
	if action.InteractionID != "" {
		pending = d.pending[action.InteractionID]
	}
	if pending == nil && action.MessageID != "" {
		if id := d.pendingByMessage[action.MessageID]; id != "" {
			pending = d.pending[id]
		}
	}
	d.pendingMu.Unlock()
	if pending == nil {
		return
	}
	if time.Now().After(pending.ExpiresAt) {
		d.resolveInteraction(pending, map[string]any{"outcome": map[string]any{"outcome": "cancelled"}}, "已过期", action.Token)
		return
	}
	if len(pending.Allowed) > 0 && action.OperatorID != "" && !pending.Allowed[action.OperatorID] {
		log.Log("connectors: ignoring card action from unauthorized operator")
		return
	}
	response, summary, ok := buildInteractionResponse(pending, action)
	if !ok {
		return
	}
	d.resolveInteraction(pending, response, summary, action.Token)
}

func buildInteractionResponse(p *pendingInteraction, action CardAction) (any, string, bool) {
	switch p.Kind {
	case "permission":
		if action.Action == "cancel" {
			return map[string]any{"outcome": map[string]any{"outcome": "cancelled"}}, "已取消", true
		}
		optionID := strings.TrimSpace(action.OptionID)
		option, exists := p.Options[optionID]
		if !exists {
			return nil, "", false
		}
		response := map[string]any{"outcome": map[string]any{"outcome": "selected", "optionId": optionID}}
		return response, "已选择：" + option.Label, true
	case "plan":
		switch action.Action {
		case "accept":
			return map[string]any{"outcome": map[string]any{"outcome": "accepted"}}, "已接受计划", true
		case "reject":
			return map[string]any{"outcome": map[string]any{"outcome": "rejected", "reason": "User rejected the plan"}}, "已拒绝计划", true
		case "cancel":
			return map[string]any{"outcome": map[string]any{"outcome": "cancelled"}}, "已取消", true
		default:
			return nil, "", false
		}
	case "ask_question":
		if action.Action == "cancel" {
			return map[string]any{"outcome": map[string]any{"outcome": "cancelled"}}, "已取消", true
		}
		answers, summary, ok := buildQuestionAnswers(p, action)
		if !ok {
			return nil, "", false
		}
		response := map[string]any{"outcome": map[string]any{"outcome": "answered", "answers": answers}}
		return response, summary, true
	default:
		return nil, "", false
	}
}

func buildQuestionAnswers(p *pendingInteraction, action CardAction) ([]map[string]any, string, bool) {
	labelByQuestion := map[string]map[string]string{}
	for _, q := range p.Questions {
		labelByQuestion[q.ID] = map[string]string{}
		for _, opt := range q.Options {
			labelByQuestion[q.ID][opt.ID] = opt.Label
		}
	}
	var answers []map[string]any
	var summaryLines []string
	if action.Action == "submit" {
		values := FormValues(action)
		for idx, q := range p.Questions {
			selected := values[idx]
			if len(selected) == 0 || (!q.AllowMultiple && len(selected) != 1) {
				return nil, "", false
			}
			for _, optionID := range selected {
				if _, exists := labelByQuestion[q.ID][optionID]; !exists {
					return nil, "", false
				}
			}
			questionType := "single"
			if q.AllowMultiple {
				questionType = "multiple"
			}
			answers = append(answers, map[string]any{
				"questionId":        q.ID,
				"questionType":      questionType,
				"selectedOptionIds": selected,
			})
			labels := make([]string, 0, len(selected))
			for _, optionID := range selected {
				labels = append(labels, labelByQuestion[q.ID][optionID])
			}
			summaryLines = append(summaryLines, q.Prompt+"："+strings.Join(labels, "、"))
		}
		return answers, "已选择：\n" + strings.Join(summaryLines, "\n"), len(answers) > 0
	}
	if action.Action == "answer" {
		var q *CardQuestion
		for i := range p.Questions {
			if p.Questions[i].ID == action.QuestionID {
				q = &p.Questions[i]
				break
			}
		}
		if q == nil {
			return nil, "", false
		}
		label, exists := labelByQuestion[q.ID][action.OptionID]
		if !exists {
			return nil, "", false
		}
		questionType := "single"
		if q.AllowMultiple {
			questionType = "multiple"
		}
		answers = append(answers, map[string]any{
			"questionId":        q.ID,
			"questionType":      questionType,
			"selectedOptionIds": []string{action.OptionID},
		})
		return answers, "已选择：\n" + q.Prompt + "：" + label, true
	}
	return nil, "", false
}

func (d *Daemon) resolveInteraction(p *pendingInteraction, value any, summary, token string) {
	if p == nil {
		return
	}
	first := false
	p.once.Do(func() {
		first = true
		select {
		case p.ch <- value:
		default:
		}
	})
	d.removePending(p)
	if !first {
		return
	}
	d.publishInteraction(p, true, summary)
	card := BuildResolvedCard(interactionTitle(p.Spec), summary)
	profile := p.Profile
	d.pendingMu.Lock()
	messageID := p.MessageID
	d.pendingMu.Unlock()
	go func() {
		if strings.TrimSpace(profile) == "" {
			return
		}
		var err error
		if strings.TrimSpace(token) != "" {
			err = UpdateCardByToken(profile, token, card)
		}
		if err == nil && strings.TrimSpace(token) != "" {
			return
		}
		if messageID != "" {
			if patchErr := PatchCard(profile, messageID, card); patchErr != nil {
				log.Log("connectors: update interaction card failed: " + patchErr.Error())
			}
		} else if err != nil {
			log.Log("connectors: update interaction card failed: " + err.Error())
		}
	}()
}

func sortedKeys(values map[string]bool) []string {
	keys := make([]string, 0, len(values))
	for key := range values {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}

func (d *Daemon) publishInteraction(p *pendingInteraction, resolved bool, summary string) {
	state := map[string]any{"id": p.ID, "sessionId": p.SessionID, "kind": p.Kind, "title": interactionTitle(p.Spec), "intro": p.Spec.Intro, "plan": p.Spec.Plan, "questions": p.Questions, "options": p.Spec.Options, "resolved": resolved, "summary": summary, "expiresAt": p.ExpiresAt.UnixMilli()}
	d.pendingMu.Lock()
	if d.interactionStates == nil {
		d.interactionStates = map[string]map[string]any{}
	}
	if old := d.interactionStates[p.ID]; old != nil && old["resolved"] == true && !resolved {
		d.pendingMu.Unlock()
		return
	}
	d.interactionStates[p.ID] = state
	if len(d.interactionStates) > 100 {
		for id, item := range d.interactionStates {
			if id != p.ID && item["resolved"] == true {
				delete(d.interactionStates, id)
				break
			}
		}
	}
	d.pendingMu.Unlock()
	d.broadcastEvent("feishu.interaction", state)
}

func (d *Daemon) interactionSnapshots() []map[string]any {
	d.pendingMu.Lock()
	defer d.pendingMu.Unlock()
	items := make([]map[string]any, 0, len(d.interactionStates))
	for _, state := range d.interactionStates {
		items = append(items, state)
	}
	return items
}
