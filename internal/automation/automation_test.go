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

func TestListRecoversStaleRunAndMissedOnceTask(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	past := time.Now().Add(-30 * time.Minute).UnixMilli()
	job := CronJob{
		ID: "stuck1", Name: "stuck one-time", Prompt: "hi", ScheduleKind: ScheduleKindOnce,
		RunAt: past, Enabled: true, ProviderID: "copilot", Workspace: home,
		Runs:          []RunSummary{{ID: "run1", At: past, StartedAt: past, Running: true, Trigger: RunTriggerSchedule}},
		LastRunStatus: "running", LastRunAt: past,
	}
	if err := saveCrons([]CronJob{job}); err != nil {
		t.Fatal(err)
	}
	if err := writeJSONAtomic(RunPath(job.ID, "run1"), RunRecord{
		ID: "run1", JobID: job.ID, At: past, StartedAt: past, Running: true, Trigger: RunTriggerSchedule, Events: []RunEvent{},
	}); err != nil {
		t.Fatal(err)
	}
	lock := runLockDir(job.ID)
	if err := os.MkdirAll(lock, 0o700); err != nil {
		t.Fatal(err)
	}
	old := time.Now().Add(-10 * time.Minute)
	if err := os.Chtimes(lock, old, old); err != nil {
		t.Fatal(err)
	}
	state, err := List()
	if err != nil {
		t.Fatal(err)
	}
	if len(state.Crons) != 1 {
		t.Fatalf("crons=%+v", state.Crons)
	}
	got := state.Crons[0]
	if got.Enabled {
		t.Fatalf("missed one-time task should be disabled: %+v", got)
	}
	if len(got.Runs) != 1 || got.Runs[0].Running || got.Runs[0].Error != "run interrupted" || got.LastRunStatus != "failed" {
		t.Fatalf("stale run not recovered: %+v", got.Runs)
	}
	rec, err := ReadRun(job.ID, "run1")
	if err != nil {
		t.Fatal(err)
	}
	if rec.Running || rec.Error != "run interrupted" {
		t.Fatalf("run record not recovered: %+v", rec)
	}
	if _, err := os.Stat(lock); !os.IsNotExist(err) {
		t.Fatalf("stale lock should be removed: %v", err)
	}
}

func TestFinishRunDisarmsOnceScheduledWithoutKillingRunner(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	future := time.Now().Add(10 * time.Minute).UnixMilli()
	job := CronJob{
		ID: "once1", Name: "once", Prompt: "hi", ScheduleKind: ScheduleKindOnce,
		RunAt: future, Enabled: true, ProviderID: "copilot", Workspace: home,
	}
	if err := saveCrons([]CronJob{job}); err != nil {
		t.Fatal(err)
	}
	rec, err := StartRun(job.ID, RunTriggerSchedule)
	if err != nil {
		t.Fatal(err)
	}
	rec.Running = false
	rec.OK = true
	rec.FinishedAt = time.Now().UnixMilli()
	if err := FinishRun(rec, "/bin/true"); err != nil {
		t.Fatal(err)
	}
	state, err := List()
	if err != nil {
		t.Fatal(err)
	}
	if state.Crons[0].Enabled {
		t.Fatalf("one-time task should be disabled after success: %+v", state.Crons[0])
	}
	if state.Crons[0].LastRunStatus != "ok" || len(state.Crons[0].Runs) != 1 || state.Crons[0].Runs[0].Running {
		t.Fatalf("finished run not persisted: %+v", state.Crons[0])
	}
}

func TestUnseenRunsAndMarkViewed(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)

	if hasUnseenRuns([]CronJob{{Runs: []RunSummary{
		{ID: "running", At: nowMs(), StartedAt: nowMs(), Running: true},
		{ID: "skipped", At: nowMs(), StartedAt: nowMs(), FinishedAt: nowMs(), Skipped: true},
	}}}, 0) {
		t.Fatal("running/skipped runs must not mark unseen")
	}

	now := nowMs()
	job := CronJob{
		ID: "job-unseen", Name: "task", Prompt: "p", ScheduleKind: ScheduleKindCron, Cron: "0 9 * * *",
		Enabled: false, ProviderID: "copilot", Workspace: home,
		Runs: []RunSummary{{ID: "done", At: now, StartedAt: now, FinishedAt: now, OK: true}},
	}
	if err := saveCrons([]CronJob{job}); err != nil {
		t.Fatal(err)
	}
	state, err := List()
	if err != nil {
		t.Fatal(err)
	}
	if !state.HasUnseenRuns {
		t.Fatal("completed run should be unseen before mark")
	}
	if err := MarkRunsViewed(); err != nil {
		t.Fatal(err)
	}
	state, err = List()
	if err != nil {
		t.Fatal(err)
	}
	if state.HasUnseenRuns {
		t.Fatal("completed run should be seen after mark")
	}

	time.Sleep(5 * time.Millisecond)
	later := nowMs()
	job.Runs = append([]RunSummary{{ID: "newer", At: later, StartedAt: later, FinishedAt: later, OK: true}}, job.Runs...)
	if err := saveCrons([]CronJob{job}); err != nil {
		t.Fatal(err)
	}
	state, err = List()
	if err != nil {
		t.Fatal(err)
	}
	if !state.HasUnseenRuns {
		t.Fatal("new run completed after mark should be unseen")
	}
}

func TestDescribeJobSchedule(t *testing.T) {
	cases := []struct {
		job  CronJob
		want string
	}{
		{CronJob{ScheduleKind: ScheduleKindCron, Cron: "*/15 * * * *"}, "每隔 15 分钟"},
		{CronJob{ScheduleKind: ScheduleKindCron, Cron: "0 */2 * * *"}, "每隔 2 小时"},
		{CronJob{ScheduleKind: ScheduleKindCron, Cron: "0 9 * * *"}, "每天 09:00"},
		{CronJob{ScheduleKind: ScheduleKindCron, Cron: "0 8 * * 1"}, "每周一 08:00"},
		{CronJob{ScheduleKind: ScheduleKindCron, Cron: "0 8 * * 1-5"}, "每周一至周五 08:00"},
		{CronJob{ScheduleKind: ScheduleKindCron, Cron: "5 10 15 * *"}, "每月 15 日 10:05"},
		{CronJob{ScheduleKind: ScheduleKindCron, Cron: "0 9 1,15 * *"}, "每月 1、15 日 09:00"},
		{CronJob{ScheduleKind: ScheduleKindCron, Cron: "0 9 * * MON-FRI"}, "每周一至周五 09:00"},
		{CronJob{ScheduleKind: ScheduleKindCron, Cron: "0 9 1 6 *"}, "0 9 1 6 *"},
		{CronJob{ScheduleKind: ScheduleKindOnce, RunAt: time.Date(2026, 12, 30, 9, 0, 0, 0, time.Local).UnixMilli()}, "仅一次 · 2026-12-30 09:00"},
	}
	for _, tc := range cases {
		if got := DescribeJobSchedule(tc.job); got != tc.want {
			t.Errorf("DescribeJobSchedule(%+v) = %q, want %q", tc.job, got, tc.want)
		}
	}
}
