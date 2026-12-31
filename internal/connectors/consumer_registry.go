package connectors

import (
	"encoding/json"
	"os"
	"path/filepath"
	"sync"

	"github.com/parksben/opensider/internal/paths"
)

var consumerRegistryMu sync.Mutex

type consumerRegistryDoc struct {
	PIDs    []int  `json:"pids"`
	Profile string `json:"profile,omitempty"`
}

func consumerRegistryPath() string {
	return filepath.Join(paths.ConnectorsDir(), "event-consumers.json")
}

func loadConsumerRegistryLocked() consumerRegistryDoc {
	doc := consumerRegistryDoc{}
	raw, err := os.ReadFile(consumerRegistryPath())
	if err == nil {
		_ = json.Unmarshal(raw, &doc)
	}
	return doc
}

func saveConsumerRegistryLocked(doc consumerRegistryDoc) {
	if len(doc.PIDs) == 0 {
		_ = os.Remove(consumerRegistryPath())
		return
	}
	if err := os.MkdirAll(filepath.Dir(consumerRegistryPath()), 0o700); err != nil {
		return
	}
	raw, err := json.Marshal(doc)
	if err != nil {
		return
	}
	_ = writeAtomic(consumerRegistryPath(), raw, 0o600)
}

func registerConsumerProcess(pid int, profile string) {
	if pid <= 0 {
		return
	}
	consumerRegistryMu.Lock()
	defer consumerRegistryMu.Unlock()
	doc := loadConsumerRegistryLocked()
	if profile != "" {
		doc.Profile = profile
	}
	for _, existing := range doc.PIDs {
		if existing == pid {
			return
		}
	}
	doc.PIDs = append(doc.PIDs, pid)
	saveConsumerRegistryLocked(doc)
}

func unregisterConsumerProcess(pid int) {
	if pid <= 0 {
		return
	}
	consumerRegistryMu.Lock()
	defer consumerRegistryMu.Unlock()
	doc := loadConsumerRegistryLocked()
	kept := doc.PIDs[:0]
	for _, existing := range doc.PIDs {
		if existing != pid {
			kept = append(kept, existing)
		}
	}
	doc.PIDs = kept
	saveConsumerRegistryLocked(doc)
}

// cleanupStaleConsumerProcesses kills event consumers left behind by a crashed daemon
// before the new daemon connects its own consumers for the same Feishu profile.
func cleanupStaleConsumerProcesses() {
	consumerRegistryMu.Lock()
	defer consumerRegistryMu.Unlock()
	doc := loadConsumerRegistryLocked()
	if len(doc.PIDs) == 0 {
		_ = os.Remove(consumerRegistryPath())
		return
	}
	for _, pid := range doc.PIDs {
		if pid <= 0 || pid == os.Getpid() {
			continue
		}
		if !consumerProcessGroupMatches(pid, doc.Profile) {
			continue
		}
		killConsumerProcess(pid)
	}
	_ = os.Remove(consumerRegistryPath())
}
