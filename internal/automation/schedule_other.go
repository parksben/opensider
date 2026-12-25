//go:build !darwin && !linux && !windows

package automation

import "fmt"

func (s Scheduler) Register(job CronJob) error {
	return fmt.Errorf("OS-level scheduling is not supported on this platform")
}
func (s Scheduler) Unregister(id string) error { return nil }
func (s Scheduler) Disarm(id string) error     { return nil }
func (s Scheduler) Sync(jobs []CronJob) error  { return nil }
func (s Scheduler) Cleanup() error             { return nil }
