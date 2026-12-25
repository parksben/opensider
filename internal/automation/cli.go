package automation

import (
	"encoding/json"
	"fmt"
	"os"
	"strings"
)

const automationUsage = `OpenSider automation CLI

Usage:
  automation cron list
  automation cron get <id>
  automation cron create --name <name> --prompt <prompt> (--cron "<5 fields>" | --at "YYYY-MM-DD HH:mm") [--agent <id>] [--model <id>] [--workspace <dir>] [--disabled]
  automation cron update <id> [--name <name>] [--prompt <prompt>] [--cron "<5 fields>" | --at "YYYY-MM-DD HH:mm"] [--agent <id>] [--model <id>] [--workspace <dir>] [--enable|--disable]
  automation cron delete <id>
  automation cron enable|disable <id>
  automation cron run <id>
  automation cron sync|cleanup
  automation quick list
  automation quick get <id|name>
  automation quick create --name <name> --content <content> [--disabled]
  automation quick update <id|name> [--name <name>] [--content <content>] [--enable|--disable]
  automation quick delete <id|name>
  automation quick enable|disable <id|name>

--cron accepts a 5-field cron expression. --at accepts local time YYYY-MM-DD HH:mm or RFC3339.
When --agent is omitted, cron create uses the most recent session selection.`

type cliFlags struct {
	values map[string]string
	bools  map[string]bool
	args   []string
}

func parseCLIFlags(args []string) (cliFlags, error) {
	flags := cliFlags{values: map[string]string{}, bools: map[string]bool{}}
	for i := 0; i < len(args); i++ {
		arg := args[i]
		if !strings.HasPrefix(arg, "--") {
			flags.args = append(flags.args, arg)
			continue
		}
		key := strings.TrimPrefix(arg, "--")
		if eq := strings.Index(key, "="); eq >= 0 {
			flags.values[key[:eq]] = key[eq+1:]
			continue
		}
		switch key {
		case "disabled", "enable", "disable", "json":
			flags.bools[key] = true
		default:
			if i+1 >= len(args) {
				return flags, fmt.Errorf("missing value for --%s", key)
			}
			i++
			flags.values[key] = args[i]
		}
	}
	return flags, nil
}

func (f cliFlags) has(key string) bool {
	_, value := f.values[key]
	_, boolean := f.bools[key]
	return value || boolean
}

func printJSON(value any) int {
	raw, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	fmt.Println(string(raw))
	return 0
}

func failCLI(err error) int {
	fmt.Fprintln(os.Stderr, err.Error())
	return 1
}

// RunCLI handles `opensider automation ...` (also the OS scheduler entry `automation run <id>`).
func RunCLI(args []string) int {
	if len(args) == 0 || args[0] == "--help" || args[0] == "-h" || args[0] == "help" {
		fmt.Println(automationUsage)
		return 0
	}
	binary, _ := os.Executable()
	switch args[0] {
	case "run":
		if len(args) < 2 {
			return failCLI(fmt.Errorf("usage: automation run <jobId>"))
		}
		jobID := args[1]
		if err := RunScheduled(jobID); err != nil {
			return failCLI(err)
		}
		// The scheduled run is finished and all state is flushed. If it was a
		// completed one-time task, clean up the loaded OS entry now that the run
		// no longer depends on staying alive.
		if state, err := List(); err == nil {
			for _, job := range state.Crons {
				if job.ID == jobID && job.ScheduleKind == ScheduleKindOnce && !job.Enabled {
					_ = (Scheduler{Binary: binary}).Unregister(job.ID)
					break
				}
			}
		}
		return 0
	case "cron":
		return runCronCLI(args[1:], binary)
	case "quick":
		return runQuickCLI(args[1:])
	default:
		return failCLI(fmt.Errorf("unknown automation command %q", args[0]))
	}
}

func runCronCLI(args []string, binary string) int {
	if len(args) == 0 {
		return failCLI(fmt.Errorf("usage: automation cron <list|get|create|update|delete|enable|disable|run|sync|cleanup>"))
	}
	cmd := args[0]
	flags, err := parseCLIFlags(args[1:])
	if err != nil {
		return failCLI(err)
	}
	switch cmd {
	case "list":
		state, err := List()
		if err != nil {
			return failCLI(err)
		}
		return printJSON(state.Crons)
	case "get":
		if len(flags.args) < 1 {
			return failCLI(fmt.Errorf("usage: automation cron get <id>"))
		}
		state, err := List()
		if err != nil {
			return failCLI(err)
		}
		for _, job := range state.Crons {
			if job.ID == flags.args[0] {
				return printJSON(job)
			}
		}
		return failCLI(fmt.Errorf("scheduled task not found"))
	case "create":
		return cronCreateCLI(flags, binary)
	case "update":
		return cronUpdateCLI(flags, binary)
	case "delete":
		if len(flags.args) < 1 {
			return failCLI(fmt.Errorf("usage: automation cron delete <id>"))
		}
		if err := DeleteCron(flags.args[0], binary); err != nil {
			return failCLI(err)
		}
		return printJSON(map[string]any{"ok": true})
	case "enable", "disable":
		if len(flags.args) < 1 {
			return failCLI(fmt.Errorf("usage: automation cron %s <id>", cmd))
		}
		if err := SetCronEnabled(flags.args[0], cmd == "enable", binary); err != nil {
			return failCLI(err)
		}
		return printJSON(map[string]any{"ok": true})
	case "run":
		if len(flags.args) < 1 {
			return failCLI(fmt.Errorf("usage: automation cron run <id>"))
		}
		record, err := RunJob(flags.args[0], RunTriggerManual, binary)
		if err != nil {
			return failCLI(err)
		}
		return printJSON(map[string]any{
			"id": record.ID, "ok": record.OK, "error": record.Error,
			"durationMs": record.DurationMs, "finalText": record.FinalText,
		})
	case "sync":
		state, err := List()
		if err != nil {
			return failCLI(err)
		}
		if err := (Scheduler{Binary: binary}).Sync(state.Crons); err != nil {
			return failCLI(err)
		}
		return printJSON(map[string]any{"ok": true})
	case "cleanup":
		if err := (Scheduler{Binary: binary}).Cleanup(); err != nil {
			return failCLI(err)
		}
		return printJSON(map[string]any{"ok": true})
	default:
		return failCLI(fmt.Errorf("unknown cron command %q", cmd))
	}
}

func cronCreateCLI(flags cliFlags, binary string) int {
	job := CronJob{Enabled: !flags.bools["disabled"]}
	job.Name = flags.values["name"]
	job.Prompt = flags.values["prompt"]
	job.Cron = flags.values["cron"]
	job.ProviderID = flags.values["agent"]
	job.ModelID = flags.values["model"]
	job.Workspace = flags.values["workspace"]
	if at := flags.values["at"]; at != "" {
		ms, err := ParseOnceAt(at)
		if err != nil {
			return failCLI(err)
		}
		job.ScheduleKind = ScheduleKindOnce
		job.RunAt = ms
	} else if job.Cron != "" {
		job.ScheduleKind = ScheduleKindCron
	} else {
		return failCLI(fmt.Errorf("either --cron or --at is required"))
	}
	if job.ProviderID == "" {
		last, _ := LastSelectionValue()
		job.ProviderID = last.ProviderID
		if job.ModelID == "" {
			job.ModelID = last.ModelID
		}
	}
	if job.ProviderID == "" {
		return failCLI(fmt.Errorf("--agent is required (no recent session selection recorded)"))
	}
	saved, err := SaveCron(job, binary)
	if err != nil {
		return failCLI(err)
	}
	return printJSON(saved)
}

func cronUpdateCLI(flags cliFlags, binary string) int {
	if len(flags.args) < 1 {
		return failCLI(fmt.Errorf("usage: automation cron update <id> [--name ...] [--prompt ...] [--cron ...|--at ...] [--agent ...] [--model ...] [--workspace ...] [--enable|--disable]"))
	}
	state, err := List()
	if err != nil {
		return failCLI(err)
	}
	var job *CronJob
	for i := range state.Crons {
		if state.Crons[i].ID == flags.args[0] {
			copy := state.Crons[i]
			job = &copy
			break
		}
	}
	if job == nil {
		return failCLI(fmt.Errorf("scheduled task not found"))
	}
	if flags.has("name") {
		job.Name = flags.values["name"]
	}
	if flags.has("prompt") {
		job.Prompt = flags.values["prompt"]
	}
	if flags.has("agent") {
		job.ProviderID = flags.values["agent"]
	}
	if flags.has("model") {
		job.ModelID = flags.values["model"]
	}
	if flags.has("workspace") {
		job.Workspace = flags.values["workspace"]
	}
	if at := flags.values["at"]; at != "" {
		ms, err := ParseOnceAt(at)
		if err != nil {
			return failCLI(err)
		}
		job.ScheduleKind = ScheduleKindOnce
		job.RunAt = ms
		job.Cron = ""
	} else if flags.has("cron") {
		job.ScheduleKind = ScheduleKindCron
		job.Cron = flags.values["cron"]
		job.RunAt = 0
	}
	if flags.bools["enable"] {
		job.Enabled = true
	}
	if flags.bools["disable"] {
		job.Enabled = false
	}
	saved, err := SaveCron(*job, binary)
	if err != nil {
		return failCLI(err)
	}
	return printJSON(saved)
}

func runQuickCLI(args []string) int {
	if len(args) == 0 {
		return failCLI(fmt.Errorf("usage: automation quick <list|get|create|update|delete|enable|disable>"))
	}
	cmd := args[0]
	flags, err := parseCLIFlags(args[1:])
	if err != nil {
		return failCLI(err)
	}
	switch cmd {
	case "list":
		state, err := List()
		if err != nil {
			return failCLI(err)
		}
		return printJSON(state.Quicks)
	case "get":
		if len(flags.args) < 1 {
			return failCLI(fmt.Errorf("usage: automation quick get <id|name>"))
		}
		state, err := List()
		if err != nil {
			return failCLI(err)
		}
		for _, item := range state.Quicks {
			if item.ID == flags.args[0] || strings.EqualFold(item.Name, flags.args[0]) {
				return printJSON(item)
			}
		}
		return failCLI(fmt.Errorf("quick command not found"))
	case "create":
		item := QuickCommand{Name: flags.values["name"], Content: flags.values["content"], Enabled: !flags.bools["disabled"]}
		saved, err := SaveQuick(item)
		if err != nil {
			return failCLI(err)
		}
		return printJSON(saved)
	case "update":
		if len(flags.args) < 1 {
			return failCLI(fmt.Errorf("usage: automation quick update <id> [--name ...] [--content ...] [--enable|--disable]"))
		}
		state, err := List()
		if err != nil {
			return failCLI(err)
		}
		var item *QuickCommand
		for i := range state.Quicks {
			if state.Quicks[i].ID == flags.args[0] || strings.EqualFold(state.Quicks[i].Name, flags.args[0]) {
				copy := state.Quicks[i]
				item = &copy
				break
			}
		}
		if item == nil {
			return failCLI(fmt.Errorf("quick command not found"))
		}
		if flags.has("name") {
			item.Name = flags.values["name"]
		}
		if flags.has("content") {
			item.Content = flags.values["content"]
		}
		if flags.bools["enable"] {
			item.Enabled = true
		}
		if flags.bools["disable"] {
			item.Enabled = false
		}
		saved, err := SaveQuick(*item)
		if err != nil {
			return failCLI(err)
		}
		return printJSON(saved)
	case "delete":
		if len(flags.args) < 1 {
			return failCLI(fmt.Errorf("usage: automation quick delete <id|name>"))
		}
		state, err := List()
		if err != nil {
			return failCLI(err)
		}
		for _, item := range state.Quicks {
			if item.ID == flags.args[0] || strings.EqualFold(item.Name, flags.args[0]) {
				if err := DeleteQuick(item.ID); err != nil {
					return failCLI(err)
				}
				return printJSON(map[string]any{"ok": true})
			}
		}
		return failCLI(fmt.Errorf("quick command not found"))
	case "enable", "disable":
		if len(flags.args) < 1 {
			return failCLI(fmt.Errorf("usage: automation quick %s <id|name>", cmd))
		}
		state, err := List()
		if err != nil {
			return failCLI(err)
		}
		for _, item := range state.Quicks {
			if item.ID == flags.args[0] || strings.EqualFold(item.Name, flags.args[0]) {
				if err := SetQuickEnabled(item.ID, cmd == "enable"); err != nil {
					return failCLI(err)
				}
				return printJSON(map[string]any{"ok": true})
			}
		}
		return failCLI(fmt.Errorf("quick command not found"))
	default:
		return failCLI(fmt.Errorf("unknown quick command %q", cmd))
	}
}
