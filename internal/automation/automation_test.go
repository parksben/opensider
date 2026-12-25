package automation

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestParseCronNext(t *testing.T) {
	spec, err := ParseCron("30 8 * * 1-5")
	if err != nil {
		t.Fatal(err)
	}
	from := time.Date(2026, 12, 26, 9, 0, 0, 0, time.Local) // Saturday
	next, ok := spec.Next(from)
	if !ok {
		t.Fatal("no next run")
	}
	if next.Weekday() != time.Monday || next.Hour() != 8 || next.Minute() != 30 {
		t.Fatalf("next = %v", next)
	}
	if _, err := ParseCron("61 * * * *"); err == nil {
		t.Fatal("expected invalid minute error")
	}
}

func TestOneTimeParse(t *testing.T) {
	ms, err := ParseOnceAt("2026-12-27 09:30")
	if err != nil {
		t.Fatal(err)
	}
	if got := time.UnixMilli(ms).In(time.Local).Format("2006-01-02 15:04"); got != "2026-12-27 09:30" {
		t.Fatalf("got %s", got)
	}
}

func TestLaunchdPlistContainsCalendarEntries(t *testing.T) {
	job := CronJob{ID: "abc123", Name: "daily", ScheduleKind: ScheduleKindCron, Cron: "0 9 * * 1-5", Enabled: true}
	plist, err := launchdPlist(job, "/tmp/opensider", "/tmp/log")
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"com.opensider.automation.abc123", "/tmp/opensider", "<key>Weekday</key><integer>1</integer>", "<key>Hour</key><integer>9</integer>", "<key>Minute</key><integer>0</integer>"} {
		if !strings.Contains(plist, want) {
			t.Fatalf("plist missing %q:\n%s", want, plist)
		}
	}
	if strings.Count(plist, "<key>Weekday</key>") != 5 {
		t.Fatalf("expected 5 weekday entries, got %d", strings.Count(plist, "<key>Weekday</key>"))
	}
}

func TestSystemdUnits(t *testing.T) {
	job := CronJob{ID: "abc123", Name: "daily", ScheduleKind: ScheduleKindCron, Cron: "0 9 * * *", Enabled: true}
	service, timer, err := systemdUnits(job, "/usr/local/bin/opensider", time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(service, `ExecStart="/usr/local/bin/opensider" automation run abc123`) {
		t.Fatalf("service = %s", service)
	}
	if !strings.Contains(timer, "OnCalendar=*-*-* 09:00:00") || !strings.Contains(timer, "Persistent=true") {
		t.Fatalf("timer = %s", timer)
	}
}

func TestWindowsTaskXML(t *testing.T) {
	job := CronJob{ID: "abc123", Name: "daily", ScheduleKind: ScheduleKindCron, Cron: "0 9 * * *", Enabled: true}
	xmlText, err := windowsTaskXML(job, `C:\opensider.exe`, "user", time.Now())
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"<CalendarTrigger>", "ScheduleByDay", "09:00:00", "<Command>C:\\opensider.exe</Command>", "automation run abc123"} {
		if !strings.Contains(xmlText, want) {
			t.Fatalf("xml missing %q:\n%s", want, xmlText)
		}
	}
}

func TestStoreQuickAndCronCleanup(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)

	q, err := SaveQuick(QuickCommand{Name: "daily", Content: "hello", Enabled: true})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := SaveQuick(QuickCommand{Name: "daily", Content: "other", Enabled: true}); err == nil {
		t.Fatal("expected duplicate quick name error")
	}
	if err := SetQuickEnabled(q.ID, false); err != nil {
		t.Fatal(err)
	}
	state, err := List()
	if err != nil || len(state.Quicks) != 1 || state.Quicks[0].Enabled {
		t.Fatalf("state=%+v err=%v", state, err)
	}
	if err := DeleteQuick(q.ID); err != nil {
		t.Fatal(err)
	}

	job, err := SaveCron(CronJob{
		Name: "task", Prompt: "do something", ScheduleKind: ScheduleKindCron, Cron: "0 9 * * *",
		Enabled: false, ProviderID: "opencode", Workspace: home,
	}, "/bin/true")
	if err != nil {
		t.Fatal(err)
	}
	rec, err := StartRun(job.ID, RunTriggerManual)
	if err != nil {
		t.Fatal(err)
	}
	rec.Running = false
	rec.OK = true
	rec.FinalText = "done"
	rec.FinishedAt = time.Now().UnixMilli()
	rec.DurationMs = 5
	if err := FinishRun(rec, "/bin/true"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(RunPath(job.ID, rec.ID)); err != nil {
		t.Fatalf("run file missing: %v", err)
	}
	state, _ = List()
	if len(state.Crons) != 1 || len(state.Crons[0].Runs) != 1 || state.Crons[0].Runs[0].FinalText != "done" {
		t.Fatalf("crons=%+v", state.Crons)
	}
	if err := DeleteCron(job.ID, "/bin/true"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(home, ".opensider", "automation", "runs", job.ID)); err == nil {
		t.Fatal("run directory should be removed with the job")
	}
}
