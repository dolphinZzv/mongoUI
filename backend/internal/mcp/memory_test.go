package mcp

import (
	"os"
	"strings"
	"testing"
)

func TestMemoryToolsProposalFlow(t *testing.T) {
	s, store := newTestServer(t, false)
	access := AgentAccess{Scopes: []string{"read", "write"}, Actor: "alice"}

	text, err := s.CallAgentTool(access, "mongoui_update_memory", map[string]any{
		"append": "- Prefer ISO dates\n",
	})
	if err != nil {
		t.Fatalf("update memory tool: %v", err)
	}
	if !strings.Contains(text, `"status": "pending_approval"`) {
		t.Fatalf("expected pending proposal: %s", text)
	}
	proposals := s.Proposals()
	if len(proposals) != 1 || proposals[0].Operation != "memory_update" || proposals[0].Status != ProposalPending {
		t.Fatalf("proposals = %#v", proposals)
	}
	// Pending proposal must not change the file yet.
	if _, err := os.Stat(store.Dir() + "/memory.md"); err == nil {
		t.Fatal("memory.md should not exist before approval")
	}
	if err := s.ApproveProposal(proposals[0].ID, "admin"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.ApplyProposal(proposals[0].ID); err != nil {
		t.Fatalf("apply memory proposal: %v", err)
	}
	read, err := s.CallAgentTool(access, "mongoui_read_memory", map[string]any{})
	if err != nil {
		t.Fatalf("read memory tool: %v", err)
	}
	if !strings.Contains(read, "Prefer ISO dates") {
		t.Fatalf("memory not updated: %s", read)
	}
}
