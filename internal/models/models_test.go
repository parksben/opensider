package models

import (
	"testing"

	"github.com/parksben/opensider/internal/protocol"
	"github.com/parksben/opensider/internal/sessioncfg"
)

func TestParseOpenCodeModelsReadsProviderSlashIDs(t *testing.T) {
	catalog := ParseOpenCodeModels("Models cache refreshed\nopencode/big-pickle\ndeepseek/deepseek-v4-flash\n")
	if len(catalog.Models) != 2 {
		t.Fatalf("got %d models: %#v", len(catalog.Models), catalog.Models)
	}
	if catalog.Models[0].ID != "opencode/big-pickle" || catalog.Models[0].Name != "opencode/big-pickle" {
		t.Fatalf("first model: %#v", catalog.Models[0])
	}
	if catalog.CurrentID != "opencode/big-pickle" {
		t.Fatalf("current %q", catalog.CurrentID)
	}
}

func TestParseAgentModelsIgnoresOpenCodeLines(t *testing.T) {
	catalog := ParseAgentModels("opencode/big-pickle\ndeepseek/deepseek-v4-flash\n")
	if len(catalog.Models) != 0 {
		t.Fatalf("agent parser must not invent names from OpenCode output: %#v", catalog.Models)
	}
}

func TestParseOpenCodeModelsSkipsNoise(t *testing.T) {
	catalog := ParseOpenCodeModels("Usage: opencode models\nnot-a-model\n{ \"verbose\": true }\nanthropic/claude-sonnet-4-6\n")
	if len(catalog.Models) != 1 || catalog.Models[0].ID != "anthropic/claude-sonnet-4-6" {
		t.Fatalf("got %#v", catalog.Models)
	}
}

func TestCatalogFromConfigOptionsPrefersPopulatedModel(t *testing.T) {
	catalog := CatalogFromConfigOptions([]sessioncfg.Option{
		{ID: "model", Category: "model", Current: "x"},
		{
			ID:       "model",
			Category: "model",
			Current:  "opencode/big-pickle",
			Values: []sessioncfg.Value{
				{ID: "opencode/big-pickle", Name: "OpenCode/Big Pickle"},
				{ID: "deepseek/deepseek-v4-flash", Name: "DeepSeek/V4 Flash"},
			},
		},
	})
	if len(catalog.Models) != 2 {
		t.Fatalf("got %d models", len(catalog.Models))
	}
	if catalog.CurrentID != "opencode/big-pickle" {
		t.Fatalf("current %q", catalog.CurrentID)
	}
}

func TestParseAcceptsObjectMap(t *testing.T) {
	options := sessioncfg.Parse(map[string]any{
		"model": map[string]any{
			"id":           "model",
			"category":     "model",
			"currentValue": "opencode/big-pickle",
			"options": []any{
				map[string]any{"value": "opencode/big-pickle", "name": "OpenCode/Big Pickle"},
			},
		},
	})
	catalog := CatalogFromConfigOptions(options)
	if len(catalog.Models) != 1 || catalog.Models[0].ID != "opencode/big-pickle" {
		t.Fatalf("got %#v from %#v", catalog.Models, options)
	}
}

func TestCatalogFromSessionModelsAcceptsArray(t *testing.T) {
	catalog := CatalogFromSessionModels([]any{
		map[string]any{"modelId": "opencode/big-pickle", "name": "Big Pickle"},
	})
	if len(catalog.Models) != 1 || catalog.Models[0].ID != "opencode/big-pickle" {
		t.Fatalf("got %#v", catalog.Models)
	}
}

func TestMergeCatalogKeepsCLIWhenACPEmpty(t *testing.T) {
	base := ParseOpenCodeModels("opencode/big-pickle\n")
	merged := MergeCatalog(base, Catalog{})
	if len(merged.Models) != 1 {
		t.Fatalf("empty ACP overlay wiped CLI list: %#v", merged.Models)
	}
}

func TestListCLIModelsUnknownKindIsEmpty(t *testing.T) {
	catalog := ListCLIModels("/bin/true", "")
	if len(catalog.Models) != 0 {
		t.Fatalf("unknown kind must not invent models: %#v", catalog.Models)
	}
}

func TestReconcileCatalogUsesFreshMembershipAndKeepsRichMetadata(t *testing.T) {
	previous := Catalog{
		Models: []protocol.AgentModel{
			{ID: "alpha/one", Name: "Alpha/One Pretty"},
			{ID: "alpha/two", Name: "Alpha/Two"},
			{ID: "alpha/current", Name: "Alpha/Current"},
		},
		CurrentID:     "alpha/current",
		ModelConfigID: "model",
	}
	fresh := Catalog{
		Models: []protocol.AgentModel{
			{ID: "alpha/one", Name: "alpha/one"},
			{ID: "beta/three", Name: "beta/three"},
			{ID: "alpha/current", Name: "alpha/current"},
		},
		CurrentID:     "beta/three",
		ModelConfigID: "model",
	}
	out := ReconcileCatalog(previous, fresh)
	if len(out.Models) != 3 {
		t.Fatalf("want 3 fresh models, got %#v", out.Models)
	}
	if out.Models[0].ID != "alpha/one" || out.Models[0].Name != "Alpha/One Pretty" {
		t.Fatalf("rich previous name was not preserved: %#v", out.Models[0])
	}
	if out.Models[1].ID != "beta/three" || out.Models[1].Name != "beta/three" {
		t.Fatalf("new model missing or malformed: %#v", out.Models[1])
	}
	for _, model := range out.Models {
		if model.ID == "alpha/two" {
			t.Fatalf("removed model survived refresh: %#v", out.Models)
		}
	}
	if out.CurrentID != "alpha/current" {
		t.Fatalf("current model should survive when still present, got %q", out.CurrentID)
	}
}

func TestReconcileCatalogFallsBackWhenCurrentRemovedAndKeepsPreviousOnEmpty(t *testing.T) {
	previous := Catalog{
		Models:        []protocol.AgentModel{{ID: "old", Name: "Old"}, {ID: "gone", Name: "Gone"}},
		CurrentID:     "gone",
		ModelConfigID: "model",
	}
	fresh := Catalog{
		Models:        []protocol.AgentModel{{ID: "old", Name: "old"}, {ID: "new", Name: "Fresh New"}},
		CurrentID:     "new",
		ModelConfigID: "model",
	}
	out := ReconcileCatalog(previous, fresh)
	if out.CurrentID != "new" || out.Models[0].Name != "Old" || out.Models[1].Name != "Fresh New" {
		t.Fatalf("unexpected reconcile result: %#v", out)
	}
	if got := ReconcileCatalog(previous, Catalog{ModelConfigID: "model"}); got.CurrentID != previous.CurrentID || len(got.Models) != len(previous.Models) {
		t.Fatalf("empty fresh snapshot must keep previous catalog: %#v", got)
	}
}
