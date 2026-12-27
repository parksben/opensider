package connectors

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
)

// AgentConnector is the secret-free connector snapshot exposed to Agent CLI tools.
type AgentConnector struct {
	ID             string            `json:"id"`
	Kind           string            `json:"kind"`
	Name           string            `json:"name"`
	Description    string            `json:"description,omitempty"`
	Instructions   string            `json:"instructions,omitempty"`
	Enabled        bool              `json:"enabled"`
	Configured     bool              `json:"configured"`
	Config         map[string]string `json:"config,omitempty"`
	CredentialKeys []string          `json:"credentialKeys,omitempty"`
	CredentialSet  map[string]bool   `json:"credentialSet,omitempty"`
}

func (s *Store) AgentList() ([]AgentConnector, error) {
	views, err := s.Views()
	if err != nil {
		return nil, err
	}
	out := make([]AgentConnector, 0, len(views))
	for _, view := range views {
		item := AgentConnector{
			ID:             view.ID,
			Kind:           view.Kind,
			Name:           view.Name,
			Description:    view.Description,
			Instructions:   view.Instructions,
			Enabled:        view.Enabled,
			Configured:     view.Configured,
			CredentialKeys: view.CredentialKeys,
			CredentialSet:  view.CredentialSet,
		}
		if view.Kind == KindBuiltin {
			switch view.ID {
			case IDGitLab:
				item.Config = map[string]string{"baseUrl": view.Config["baseUrl"]}
			case IDMeegle:
				item.Config = map[string]string{"host": view.Config["host"]}
			case IDFeishu:
				item.Config = map[string]string{
					"appId":    view.Config["appId"],
					"authMode": view.Config["authMode"],
				}
			}
		}
		out = append(out, item)
	}
	return out, nil
}

type agentSavePayload struct {
	ID           string            `json:"id"`
	Config       map[string]string `json:"config"`
	Secrets      map[string]string `json:"secrets"`
	ClearSecrets []string          `json:"clearSecrets"`
	Enabled      *bool             `json:"enabled"`
	Custom       *CustomInput      `json:"custom"`
}

func cmdList(store *Store, args []string) int {
	asJSON := false
	for _, arg := range args {
		if arg == "--json" {
			asJSON = true
			continue
		}
		fmt.Fprintf(os.Stderr, "connectors list: unknown option %q\n", arg)
		return 2
	}
	list, err := store.AgentList()
	if err != nil {
		fmt.Fprintln(os.Stderr, "connectors:", err.Error())
		return 1
	}
	if asJSON {
		writeJSON(map[string]any{"ok": true, "connectors": list})
		return 0
	}
	for _, item := range list {
		status := "not configured"
		if item.Enabled {
			status = "enabled"
		} else if item.Configured {
			status = "disabled (configured)"
		}
		keys := ""
		if len(item.CredentialKeys) > 0 {
			keys = " credentials=" + strings.Join(item.CredentialKeys, ",")
		}
		fmt.Printf("%s\t%s\t%s\t%s%s\n", item.ID, item.Kind, item.Name, status, keys)
	}
	return 0
}

func parseSavePayload(args []string) (*agentSavePayload, error) {
	var raw []byte
	hasStdin := false
	hasJSON := false
	for i := 0; i < len(args); i++ {
		arg := args[i]
		switch arg {
		case "--stdin":
			if hasStdin {
				return nil, errors.New("--stdin specified more than once")
			}
			hasStdin = true
			data, err := io.ReadAll(io.LimitReader(os.Stdin, 1<<20))
			if err != nil {
				return nil, fmt.Errorf("read stdin: %w", err)
			}
			raw = data
		case "--json":
			if hasJSON {
				return nil, errors.New("--json specified more than once")
			}
			hasJSON = true
			if i+1 >= len(args) {
				return nil, errors.New("missing value for --json")
			}
			i++
			raw = []byte(args[i])
		default:
			return nil, fmt.Errorf("unknown save option %q", arg)
		}
	}
	if hasStdin && hasJSON {
		return nil, errors.New("use either --stdin or --json, not both")
	}
	if len(bytes.TrimSpace(raw)) == 0 {
		return nil, errors.New("save requires a JSON payload via --stdin or --json")
	}
	var payload agentSavePayload
	if err := json.Unmarshal(raw, &payload); err != nil {
		return nil, fmt.Errorf("invalid JSON payload: %w", err)
	}
	return &payload, nil
}

func saveFromPayload(store *Store, payload *agentSavePayload) (View, string, error) {
	if payload == nil {
		return View{}, "", errors.New("missing save payload")
	}
	if payload.Custom != nil {
		input := *payload.Custom
		if strings.TrimSpace(input.ID) == "" {
			input.ID = strings.TrimSpace(payload.ID)
		}
		if input.Enabled == nil {
			input.Enabled = payload.Enabled
		}
		if input.Secrets == nil {
			input.Secrets = payload.Secrets
		}
		if len(input.ClearSecrets) == 0 {
			input.ClearSecrets = payload.ClearSecrets
		}
		saved, err := store.SaveCustom(input)
		if err != nil {
			return View{}, "", err
		}
		return store.ViewOf(*saved), saved.ID, nil
	}
	id := strings.TrimSpace(payload.ID)
	if id == "" {
		return View{}, "", errors.New("connector id is required")
	}
	if id == IDFeishu || id == IDMeegle {
		return View{}, "", fmt.Errorf("%s setup requires connectors connect %s", id, id)
	}
	if _, ok := builtinMeta[id]; !ok {
		return View{}, "", fmt.Errorf("unknown builtin connector %q; custom connectors require a custom payload", id)
	}
	if id != IDGitLab && len(payload.Config) > 0 {
		return View{}, "", fmt.Errorf("connector %s does not accept config fields", id)
	}
	saved, err := store.SaveBuiltin(id, payload.Config, payload.Secrets, payload.ClearSecrets, payload.Enabled)
	if err != nil {
		return View{}, "", err
	}
	return store.ViewOf(*saved), saved.ID, nil
}

func cmdSave(store *Store, args []string) int {
	payload, err := parseSavePayload(args)
	if err != nil {
		writeJSON(map[string]any{"ok": false, "error": err.Error()})
		return 2
	}
	view, id, err := saveFromPayload(store, payload)
	if err != nil {
		writeJSON(map[string]any{"ok": false, "error": err.Error()})
		return 1
	}
	writeJSON(map[string]any{"ok": true, "id": id, "view": view})
	return 0
}

func cmdSetEnabled(store *Store, args []string, enabled bool) int {
	if len(args) != 1 || strings.TrimSpace(args[0]) == "" {
		writeJSON(map[string]any{"ok": false, "error": "usage: connectors enable|disable <connector-id>"})
		return 2
	}
	saved, err := store.SetEnabled(strings.TrimSpace(args[0]), enabled)
	if err != nil {
		writeJSON(map[string]any{"ok": false, "error": err.Error()})
		return 1
	}
	writeJSON(map[string]any{"ok": true, "id": saved.ID, "view": store.ViewOf(*saved)})
	return 0
}

func cmdDelete(store *Store, args []string) int {
	if len(args) != 1 || strings.TrimSpace(args[0]) == "" {
		writeJSON(map[string]any{"ok": false, "error": "usage: connectors delete <custom-connector-id>"})
		return 2
	}
	id := strings.TrimSpace(args[0])
	if err := store.DeleteCustom(id); err != nil {
		writeJSON(map[string]any{"ok": false, "error": err.Error()})
		return 1
	}
	writeJSON(map[string]any{"ok": true, "deleted": id})
	return 0
}

func writeJSON(value any) {
	raw, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		fmt.Fprintln(os.Stderr, "connectors:", err.Error())
		return
	}
	fmt.Println(string(raw))
}
