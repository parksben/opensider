package host

import (
	"strings"
	"time"

	"github.com/parksben/opensider/internal/detect"
	"github.com/parksben/opensider/internal/log"
	"github.com/parksben/opensider/internal/models"
	"github.com/parksben/opensider/internal/sessioncfg"
)

const modelsRefreshTTL = 15 * time.Second

func boolFlag(v any) bool {
	flag, _ := v.(bool)
	return flag
}

func (h *Host) handleModelsRefresh(msg map[string]any) {
	h.requestModelsRefresh(providerIDFromMsg(msg), boolFlag(msg["force"]))
}

// requestModelsRefresh coalesces refreshes per provider. Explicit menu-open refreshes
// (force=true) bypass the TTL; focus/ready refreshes are throttled so a panel returning to
// the foreground does not spawn an Agent probe every time.
func (h *Host) requestModelsRefresh(providerID string, force bool) {
	providerID = strings.TrimSpace(providerID)
	h.mu.Lock()
	if providerID == "" {
		providerID = h.activeProvider
	}
	p := h.stateForLocked(providerID)
	if p == nil || p.agent == nil {
		h.mu.Unlock()
		return
	}
	if p.modelsRefreshActive {
		p.modelsRefreshQueued = true
		h.mu.Unlock()
		return
	}
	if !force && !p.modelsRefreshedAt.IsZero() && time.Since(p.modelsRefreshedAt) < modelsRefreshTTL {
		h.mu.Unlock()
		return
	}
	p.modelsRefreshActive = true
	p.modelsRefreshQueued = false
	agent := p.agent
	seq := p.connectSeq
	h.mu.Unlock()
	go h.runModelsRefresh(providerID, agent, seq)
}

func (h *Host) runModelsRefresh(providerID string, agent *detect.ResolvedAgent, seq int) {
	for {
		fresh := h.fetchFreshModelCatalog(providerID, agent)
		h.mu.Lock()
		p := h.stateForLocked(providerID)
		if p == nil || p.connectSeq != seq || p.agent != agent {
			h.mu.Unlock()
			return
		}
		if len(fresh.Models) > 0 {
			p.catalog = models.ReconcileCatalog(p.catalog, fresh)
			if h.activeProvider == providerID {
				h.catalog = p.catalog
			}
		}
		p.modelsRefreshedAt = time.Now()
		if p.modelsRefreshQueued {
			p.modelsRefreshQueued = false
			h.mu.Unlock()
			continue
		}
		p.modelsRefreshActive = false
		h.mu.Unlock()
		h.applyFallbackModelsFor(providerID)
		h.sendModelsFor(providerID)
		return
	}
}

func (h *Host) fetchFreshModelCatalog(providerID string, agent *detect.ResolvedAgent) models.Catalog {
	if agent == nil {
		return models.Catalog{}
	}
	if agent.Profile.ListModels != "" {
		if fresh := models.ListCLIModels(agent.Command, agent.Profile.ListModels); len(fresh.Models) > 0 {
			return fresh
		}
	}
	return h.probeModelCatalog(providerID)
}

func (h *Host) probeModelCatalog(providerID string) models.Catalog {
	client, err := h.startProbeClient(providerID)
	if err != nil {
		log.Log("model refresh probe skipped: " + err.Error())
		return models.Catalog{}
	}
	defer client.Stop()
	opened, err := client.CreateSession()
	if err != nil {
		log.Log("model refresh probe session failed: " + err.Error())
		return models.Catalog{}
	}
	catalog := models.CatalogFromConfigOptions(sessioncfg.Parse(opened.ConfigOptions))
	catalog = models.MergeCatalog(catalog, models.CatalogFromSessionModels(opened.Models))
	if catalog.ModelConfigID == "" {
		catalog.ModelConfigID = "model"
	}
	return catalog
}
