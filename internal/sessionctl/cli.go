package sessionctl

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"
	"time"

	"github.com/parksben/opensider/internal/paths"
)

const usage = `Usage: sessions <list|get|create|update|delete|config|switch> [options]
Commands:
  sessions list
  sessions get <session-id>
  sessions create --title <title> [--no-feishu-group]
  sessions update <session-id> --title <title>
  sessions delete <session-id>
  sessions config <session-id>
  sessions switch <session-id> [--agent <id>] [--model <id>] [--effort <value>]
  --json is accepted and JSON output is always used.`

func RunCLI(args []string) int {
	if len(args) == 0 {
		return printResult(Result{OK: false, Error: usage})
	}
	action := strings.TrimSpace(args[0])
	rest := args[1:]
	id := ""
	title := ""
	agentID := ""
	modelID := ""
	effort := ""
	createFeishu := true
	for i := 0; i < len(rest); i++ {
		arg := rest[i]
		switch {
		case arg == "--json":
			continue
		case arg == "--no-feishu-group":
			createFeishu = false
			continue
		case arg == "--feishu-group":
			createFeishu = true
			continue
		case arg == "--title" && i+1 < len(rest):
			i++
			title = rest[i]
			continue
		case strings.HasPrefix(arg, "--title="):
			title = strings.TrimPrefix(arg, "--title=")
			continue
		case arg == "--agent" && i+1 < len(rest):
			i++
			agentID = rest[i]
			continue
		case strings.HasPrefix(arg, "--agent="):
			agentID = strings.TrimPrefix(arg, "--agent=")
			continue
		case arg == "--model" && i+1 < len(rest):
			i++
			modelID = rest[i]
			continue
		case strings.HasPrefix(arg, "--model="):
			modelID = strings.TrimPrefix(arg, "--model=")
			continue
		case arg == "--effort" && i+1 < len(rest):
			i++
			effort = rest[i]
			continue
		case strings.HasPrefix(arg, "--effort="):
			effort = strings.TrimPrefix(arg, "--effort=")
			continue
		case strings.HasPrefix(arg, "--"):
			return printResult(Result{OK: false, Error: fmt.Sprintf("unknown flag %q", arg)})
		case id == "":
			id = arg
			continue
		default:
			return printResult(Result{OK: false, Error: fmt.Sprintf("unexpected argument %q", arg)})
		}
	}
	argsMap := map[string]any{}
	switch action {
	case "list":
		if id != "" {
			return printResult(Result{OK: false, Error: "list does not take a session id"})
		}
	case "get", "delete", "config":
		if strings.TrimSpace(id) == "" {
			return printResult(Result{OK: false, Error: "session id is required"})
		}
		argsMap["id"] = id
	case "switch":
		if strings.TrimSpace(id) == "" {
			return printResult(Result{OK: false, Error: "session id is required"})
		}
		if strings.TrimSpace(agentID) == "" && strings.TrimSpace(modelID) == "" && strings.TrimSpace(effort) == "" {
			return printResult(Result{OK: false, Error: "at least one of --agent, --model, or --effort is required"})
		}
		argsMap["id"] = id
		if strings.TrimSpace(agentID) != "" {
			argsMap["agent"] = strings.TrimSpace(agentID)
		}
		if strings.TrimSpace(modelID) != "" {
			argsMap["model"] = strings.TrimSpace(modelID)
		}
		if strings.TrimSpace(effort) != "" {
			argsMap["effort"] = strings.TrimSpace(effort)
		}
	case "update":
		if strings.TrimSpace(id) == "" {
			return printResult(Result{OK: false, Error: "session id is required"})
		}
		if strings.TrimSpace(title) == "" {
			return printResult(Result{OK: false, Error: "--title is required"})
		}
		argsMap["id"] = id
		argsMap["title"] = title
	case "create":
		if id != "" {
			return printResult(Result{OK: false, Error: "create does not take a session id"})
		}
		argsMap["title"] = title
		argsMap["createFeishuGroup"] = createFeishu
	default:
		return printResult(Result{OK: false, Error: fmt.Sprintf("unknown session action %q\n%s", action, usage)})
	}

	cmd := Command{
		ID:        NewID(),
		Action:    action,
		Args:      argsMap,
		Root:      paths.SessionControlRoot(),
		CreatedAt: time.Now().UTC(),
	}
	if err := WriteCommand(cmd); err != nil {
		return printResult(Result{ID: cmd.ID, OK: false, Error: err.Error()})
	}
	timeout := 30 * time.Second
	if action == "create" {
		timeout = 100 * time.Second
	}
	res, err := WaitResult(cmd.ID, timeout)
	if err != nil {
		if errors.Is(err, ErrTimeout) {
			res = Result{ID: cmd.ID, OK: false, Error: "timed out waiting for OpenSider; make sure the OpenSider Host or connector daemon is running"}
		} else {
			res = Result{ID: cmd.ID, OK: false, Error: err.Error()}
		}
		return printResult(res)
	}
	if res.ID == "" {
		res.ID = cmd.ID
	}
	return printResult(res)
}

func printResult(res Result) int {
	raw, err := json.MarshalIndent(res, "", "  ")
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	fmt.Println(string(raw))
	if res.OK {
		return 0
	}
	return 1
}
