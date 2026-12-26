package protocol

import "testing"

func TestPageMethodsStayWatchedAndAreNotHostOnly(t *testing.T) {
	for _, method := range []string{"getMeta", "getReadable", "getInteractive", "click", "screenshot"} {
		if !IsPageMethod(method) {
			t.Fatalf("%s should be a page method", method)
		}
		if IsHostMethod(method) {
			t.Fatalf("%s must not be stolen by HostMethods", method)
		}
		if !IsWatchedMethod(method) {
			t.Fatalf("%s should still be watched", method)
		}
	}
}

func TestReportArtifactsIsRemovedFromProtocol(t *testing.T) {
	if IsPageMethod("reportArtifacts") || IsHostMethod("reportArtifacts") || IsWatchedMethod("reportArtifacts") {
		t.Fatal("reportArtifacts must be removed from protocol and command watching")
	}
	for _, entry := range ToolCatalog {
		if entry.Name == "reportArtifacts" {
			t.Fatal("reportArtifacts must not be advertised in ToolCatalog")
		}
	}
	for _, method := range []string{"requestUserTakeover", "requestUserInput"} {
		if !IsHostMethod(method) || !IsWatchedMethod(method) {
			t.Fatalf("%s should remain a watched host method", method)
		}
	}
}
