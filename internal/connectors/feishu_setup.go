package connectors

import (
	_ "embed"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const FeishuAppName = "OpenSider"

//go:embed assets/opensider-agent.png
var feishuAppAvatarPNG []byte

// AutoConfigureFeishuApp best-effort applies app branding (only for newly
// auto-created apps), bot ability, scopes/events/callbacks and submits a
// publish request. Failures are returned as human-readable warnings so the
// caller can guide the user without breaking the connection flow.
func AutoConfigureFeishuApp(profile, appID string, brand bool) (warnings []string, branded bool) {
	appID = strings.TrimSpace(appID)
	if appID == "" {
		return nil, false
	}
	if brand {
		brandWarnings, ok := configureFeishuBrand(profile, appID)
		warnings = append(warnings, brandWarnings...)
		branded = ok
	}
	abilityData := map[string]any{
		"bot": map[string]any{"enable": true},
	}
	abilityOK := false
	if _, err := larkAPICall(profile, "PATCH", "/open-apis/application/v7/applications/"+appID+"/ability", abilityData, "", ""); err != nil {
		warnings = append(warnings, "enable bot ability: "+shortError(err))
	} else {
		abilityOK = true
	}
	configData := map[string]any{
		"scope": map[string]any{
			"add_scopes": feishuMissingScopeItems(profile, appID),
		},
		"event": map[string]any{
			"subscription_type": "websocket",
			"add_events":        append([]string(nil), FeishuRequiredEvents...),
		},
		"callback": map[string]any{
			"callback_type": "websocket",
			"add_callbacks": []string{FeishuCardCallback},
		},
	}
	configOK := false
	if _, err := larkAPICall(profile, "PATCH", "/open-apis/application/v7/applications/"+appID+"/config", configData, "", ""); err != nil {
		warnings = append(warnings, "update app scopes/events: "+shortError(err))
	} else {
		configOK = true
	}
	if abilityOK || configOK {
		publishData := map[string]any{
			"mobile_default_ability": "bot",
			"pc_default_ability":     "bot",
			"remark":                 "Configure OpenSider Agent connector",
			"changelog":              "Enable OpenSider Agent bot capabilities, permissions, events and callbacks",
		}
		if _, err := larkAPICall(profile, "POST", "/open-apis/application/v7/applications/"+appID+"/publish", publishData, "", ""); err != nil {
			warnings = append(warnings, "submit app publish: "+shortError(err))
		}
	}
	return warnings, branded
}

func configureFeishuBrand(profile, appID string) ([]string, bool) {
	dir, err := os.MkdirTemp("", "opensider-feishu-avatar-*")
	if err != nil {
		return []string{"update app name/avatar: " + shortError(err)}, false
	}
	defer os.RemoveAll(dir)
	avatarName := "opensider-agent.png"
	if err := os.WriteFile(filepath.Join(dir, avatarName), feishuAppAvatarPNG, 0o600); err != nil {
		return []string{"update app name/avatar: " + shortError(err)}, false
	}
	uploaded, err := larkAPICall(profile, "POST", "/open-apis/application/v7/app_avatar/upload", nil, "avatar="+avatarName, dir)
	avatarURL := ""
	if err != nil {
		return []string{"upload app avatar: " + shortError(err)}, false
	}
	avatarURL = firstString(uploaded, "url", "avatar_url")
	if avatarURL == "" {
		return []string{"upload app avatar: response did not include an avatar URL"}, false
	}
	baseData := map[string]any{
		"i18ns": []map[string]any{
			{"i18n_key": "zh_cn", "name": FeishuAppName},
			{"i18n_key": "en_us", "name": FeishuAppName},
		},
		"avatar_url": avatarURL,
	}
	if _, err := larkAPICall(profile, "PATCH", "/open-apis/application/v7/applications/"+appID+"/base", baseData, "", ""); err != nil {
		return []string{"update app name/avatar: " + shortError(err)}, false
	}
	return nil, true
}

func feishuMissingScopeItems(profile, appID string) []map[string]string {
	existing := map[string]bool{}
	if info, err := larkAPICall(profile, "GET", "/open-apis/application/v6/applications/"+appID, nil, "", ""); err == nil {
		collectFeishuScopes := func(scopes []any, tokenType string) {
			for _, raw := range scopes {
				item, ok := raw.(map[string]any)
				if !ok {
					continue
				}
				name := firstString(item, "scope", "scope_name")
				if name == "" {
					continue
				}
				tokenTypes := item["token_types"]
				if tokenTypes == nil {
					if tokenType != "" {
						existing[tokenType+":"+name] = true
					} else {
						existing["tenant:"+name] = true
						existing["user:"+name] = true
					}
					continue
				}
				if list, ok := tokenTypes.([]any); ok {
					for _, value := range list {
						if text, ok := value.(string); ok && strings.TrimSpace(text) != "" {
							existing[strings.TrimSpace(text)+":"+name] = true
						}
					}
				}
			}
		}
		if app, ok := info["app"].(map[string]any); ok {
			if scopes, ok := app["scopes"].([]any); ok {
				collectFeishuScopes(scopes, "")
			}
		}
		if scopes, ok := info["scopes"].([]any); ok {
			collectFeishuScopes(scopes, "")
		}
	}
	items := make([]map[string]string, 0, len(FeishuRequiredScopes)+len(FeishuRequiredUserScopes))
	seen := map[string]bool{}
	add := func(tokenType string, scopes []string) {
		for _, scope := range scopes {
			key := tokenType + ":" + scope
			if seen[key] || strings.TrimSpace(scope) == "" || existing[key] {
				continue
			}
			seen[key] = true
			items = append(items, map[string]string{"scope_name": scope, "token_type": tokenType})
		}
	}
	add("tenant", FeishuRequiredScopes)
	add("user", FeishuRequiredUserScopes)
	return items
}

func larkAPICall(profile, method, path string, data any, fileArg, dir string) (map[string]any, error) {
	args := []string{"api", strings.ToUpper(strings.TrimSpace(method)), path, "--as", "bot"}
	if data != nil {
		raw, err := json.Marshal(data)
		if err != nil {
			return nil, err
		}
		args = append(args, "--data", string(raw))
	}
	if strings.TrimSpace(fileArg) != "" {
		args = append(args, "--file", fileArg)
	}
	out, _, err := runLark(profile, args, larkOptions{timeout: 45 * time.Second, dir: dir})
	if err != nil {
		return nil, err
	}
	parsed, parseErr := parseJSONOutput(out)
	if parseErr != nil {
		return map[string]any{}, nil
	}
	if inner, ok := parsed["data"].(map[string]any); ok {
		return inner, nil
	}
	if bot, ok := parsed["bot"].(map[string]any); ok {
		return bot, nil
	}
	return parsed, nil
}

func CheckFeishuScopes(profile string) map[string]string {
	failures := map[string]string{}
	out, _, err := runLark(profile, []string{"auth", "scopes", "--json"}, larkOptions{timeout: 25 * time.Second})
	if err != nil {
		return failures
	}
	parsed, err := parseJSONOutput(out)
	if err != nil {
		return failures
	}
	rawScopes, hasScopes := parsed["scopes"].([]any)
	rawUserScopes, hasUserScopes := parsed["userScopes"].([]any)
	if !hasScopes && !hasUserScopes {
		return failures
	}
	collect := func(items []any) map[string]bool {
		enabled := map[string]bool{}
		for _, item := range items {
			if value, ok := item.(string); ok && strings.TrimSpace(value) != "" {
				enabled[strings.TrimSpace(value)] = true
			}
		}
		return enabled
	}
	check := func(required []string, enabled map[string]bool) {
		for _, scope := range required {
			if !enabled[scope] {
				failures["scope:"+scope] = "missing permission " + scope
			}
		}
	}
	if hasScopes {
		check(FeishuRequiredScopes, collect(rawScopes))
		if !hasUserScopes {
			check(FeishuRequiredUserScopes, collect(rawScopes))
		}
	}
	if hasUserScopes {
		check(FeishuRequiredUserScopes, collect(rawUserScopes))
	}
	return failures
}

func shortError(err error) string {
	if err == nil {
		return ""
	}
	msg := strings.TrimSpace(err.Error())
	if len(msg) > 500 {
		msg = msg[:500] + "…"
	}
	if msg == "" {
		msg = "unknown error"
	}
	return msg
}
