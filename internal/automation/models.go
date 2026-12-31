package automation

import (
	"fmt"
	"os"
	"strings"
	"time"

	"github.com/parksben/opensider/internal/log"
	"github.com/parksben/opensider/internal/models"
	"github.com/parksben/opensider/internal/paths"
	"github.com/parksben/opensider/internal/protocol"
	"github.com/parksben/opensider/internal/sessioncfg"
)

// ListAgentModels resolves the model catalog advertised by one Agent without touching a chat session.
func ListAgentModels(providerID string) ([]protocol.AgentModel, error) {
	providerID = strings.TrimSpace(providerID)
	if providerID == "" {
		return nil, fmt.Errorf("agent is required")
	}
	agent, err := resolveJobAgent(providerID)
	if err != nil {
		return nil, err
	}
	if agent.Profile.ListModels != "" {
		if catalog := models.ListCLIModels(agent.Command, agent.Profile.ListModels); len(catalog.Models) > 0 {
			return catalog.Models, nil
		}
	}
	cwd := paths.WorkspaceDir()
	if cwd != "" {
		_ = os.MkdirAll(cwd, 0o755)
	}
	var recorderRef *runRecorder
	client := makeACPClient(agent, cwd, &recorderRef, nil)
	if err := client.Start(); err != nil {
		log.Log("automation model probe start failed: " + err.Error())
		return []protocol.AgentModel{}, nil
	}
	defer client.Stop()
	timer := time.AfterFunc(20*time.Second, func() { client.Stop() })
	defer timer.Stop()
	if err := client.Initialize(); err != nil {
		log.Log("automation model probe init failed: " + err.Error())
		return []protocol.AgentModel{}, nil
	}
	opened, err := client.CreateSession()
	if err != nil {
		log.Log("automation model probe session failed: " + err.Error())
		return []protocol.AgentModel{}, nil
	}
	catalog := models.CatalogFromConfigOptions(sessioncfg.Parse(opened.ConfigOptions))
	catalog = models.MergeCatalog(catalog, models.CatalogFromSessionModels(opened.Models))
	if len(catalog.Models) == 0 && agent.Profile.ID == "copilot" {
		catalog = models.MergeCatalog(catalog, models.CopilotFallbackCatalog())
	}
	return models.UniqueModels(catalog.Models), nil
}
