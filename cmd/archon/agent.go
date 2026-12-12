package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"

	runtimeagent "github.com/hacrex/Archon-AI/internal/agent"
	"github.com/hacrex/Archon-AI/internal/api"
	"go.yaml.in/yaml/v3"
)

type localAgentDeployment struct {
	Manifest  api.AgentFunction `json:"manifest"`
	SourceDir string            `json:"sourceDir"`
	Python    string            `json:"python"`
	Deployed  time.Time         `json:"deployedAt"`
}

type agentInvocationLog struct {
	Timestamp time.Time `json:"timestamp"`
	Agent     string    `json:"agent"`
	RequestID string    `json:"requestId"`
	Success   bool      `json:"success"`
	Payload   any       `json:"payload,omitempty"`
	Error     string    `json:"error,omitempty"`
	Warning   string    `json:"warning,omitempty"`
}

func agentDeploy(args []string) error {
	flags := flag.NewFlagSet("agent deploy", flag.ContinueOnError)
	flags.SetOutput(os.Stderr)
	project := flags.String("project", "", "owning project name")
	manifestPath := flags.String("manifest", "", "agent manifest path; defaults to agent.yaml in the source directory")
	python := flags.String("python", "python3", "Python executable")
	if err := flags.Parse(projectFlagArgs(args)); err != nil {
		return err
	}
	if flags.NArg() != 1 {
		return errors.New("usage: archon agent deploy <source-directory> --project <project> [--manifest <path>]")
	}
	if strings.TrimSpace(*project) == "" {
		return errors.New("--project is required")
	}
	sourceDir, err := filepath.Abs(flags.Arg(0))
	if err != nil {
		return fmt.Errorf("resolve source directory: %w", err)
	}
	if info, statErr := os.Stat(sourceDir); statErr != nil || !info.IsDir() {
		if statErr != nil {
			return fmt.Errorf("source directory: %w", statErr)
		}
		return errors.New("source directory is not a directory")
	}
	manifest := *manifestPath
	if manifest == "" {
		manifest = filepath.Join(sourceDir, "agent.yaml")
	}
	manifest, err = filepath.Abs(manifest)
	if err != nil {
		return fmt.Errorf("resolve manifest path: %w", err)
	}
	data, err := os.ReadFile(manifest)
	if err != nil {
		return fmt.Errorf("read manifest: %w", err)
	}
	var function api.AgentFunction
	decoder := yaml.NewDecoder(strings.NewReader(string(data)))
	decoder.KnownFields(true)
	if err := decoder.Decode(&function); err != nil {
		return fmt.Errorf("decode manifest: %w", err)
	}
	if function.Metadata.Project == "" {
		function.Metadata.Project = *project
	}
	if function.Metadata.Project != *project {
		return fmt.Errorf("manifest project %q does not match --project %q", function.Metadata.Project, *project)
	}
	if function.APIVersion == "" {
		function.APIVersion = api.APIVersion
	}
	if function.Kind == "" {
		function.Kind = "AgentFunction"
	}
	if err := function.Spec.Validate(); err != nil {
		return err
	}
	if function.Spec.Isolation != "trusted" {
		fmt.Fprintln(os.Stderr, runtimeagent.TrustedExecutionWarning)
	}
	deployment := localAgentDeployment{Manifest: function, SourceDir: sourceDir, Python: *python, Deployed: time.Now().UTC()}
	path, err := saveDeployment(deployment)
	if err != nil {
		return err
	}
	fmt.Printf("deployed agent %q for project %q\n", function.Metadata.Name, *project)
	fmt.Printf("registration: %s\n", path)
	return nil
}

func agentInvoke(args []string) error {
	flags := flag.NewFlagSet("agent invoke", flag.ContinueOnError)
	flags.SetOutput(os.Stderr)
	data := flags.String("data", "{}", "JSON request payload")
	requestID := flags.String("request-id", "", "request identifier; generated when omitted")
	project := flags.String("project", "", "project name when agent names are not unique")
	if err := flags.Parse(projectFlagArgs(args)); err != nil {
		return err
	}
	if flags.NArg() != 1 {
		return errors.New("usage: archon agent invoke <agent> --data <json>")
	}
	var payload any
	if err := json.Unmarshal([]byte(*data), &payload); err != nil {
		return fmt.Errorf("--data must be valid JSON: %w", err)
	}
	deployment, path, err := findDeployment(flags.Arg(0), *project)
	if err != nil {
		return err
	}
	if *requestID == "" {
		*requestID = fmt.Sprintf("cli-%d", time.Now().UnixNano())
	}
	result, runErr := runtimeagent.Run(context.Background(), runtimeagent.Config{
		Python: deployment.Python, SourceDir: deployment.SourceDir, Entrypoint: deployment.Manifest.Spec.Entrypoint,
	}, runtimeagent.Request{Payload: payload, RequestID: *requestID})
	entry := agentInvocationLog{Timestamp: time.Now().UTC(), Agent: deployment.Manifest.Metadata.Name, RequestID: *requestID, Success: runErr == nil, Warning: result.Warning}
	if runErr != nil {
		entry.Error = redactString(runErr.Error())
		_ = appendInvocationLog(path, entry)
		return runErr
	}
	entry.Payload = redactInvocationValue(result.Payload)
	if err := appendInvocationLog(path, entry); err != nil {
		return err
	}
	fmt.Fprintln(os.Stderr, result.Warning)
	return printJSON(result.Payload)
}

func agentLogs(args []string) error {
	flags := flag.NewFlagSet("agent logs", flag.ContinueOnError)
	flags.SetOutput(os.Stderr)
	project := flags.String("project", "", "project name when agent names are not unique")
	follow := flags.Bool("follow", false, "follow new invocation records")
	if err := flags.Parse(projectFlagArgs(args)); err != nil {
		return err
	}
	if flags.NArg() != 1 {
		return errors.New("usage: archon agent logs <agent> [--follow]")
	}
	_, path, err := findDeployment(flags.Arg(0), *project)
	if err != nil {
		return err
	}
	for {
		file, openErr := os.Open(path)
		if openErr != nil {
			if errors.Is(openErr, os.ErrNotExist) {
				fmt.Println("no invocations recorded")
				return nil
			}
			return openErr
		}
		_, _ = io.Copy(os.Stdout, file)
		_ = file.Close()
		if !*follow {
			return nil
		}
		time.Sleep(500 * time.Millisecond)
	}
}

func localAgentDir() string { return filepath.Join(".archon", "agents") }

func saveDeployment(deployment localAgentDeployment) (string, error) {
	if err := os.MkdirAll(localAgentDir(), 0o700); err != nil {
		return "", fmt.Errorf("create local agent registry: %w", err)
	}
	_ = os.Chmod(".archon", 0o700)
	name := deployment.Manifest.Metadata.Project + "--" + deployment.Manifest.Metadata.Name
	path := filepath.Join(localAgentDir(), name+".json")
	data, err := json.MarshalIndent(deployment, "", "  ")
	if err != nil {
		return "", fmt.Errorf("encode deployment: %w", err)
	}
	if err := os.WriteFile(path, data, 0o600); err != nil {
		return "", fmt.Errorf("write deployment: %w", err)
	}
	return path, nil
}

func findDeployment(name, project string) (*localAgentDeployment, string, error) {
	entries, err := os.ReadDir(localAgentDir())
	if err != nil {
		return nil, "", fmt.Errorf("read local agent registry: %w", err)
	}
	var matches []string
	for _, entry := range entries {
		if !strings.HasSuffix(entry.Name(), ".json") || strings.HasSuffix(entry.Name(), ".log") {
			continue
		}
		path := filepath.Join(localAgentDir(), entry.Name())
		data, readErr := os.ReadFile(path)
		if readErr != nil {
			return nil, "", fmt.Errorf("read deployment %s: %w", entry.Name(), readErr)
		}
		var deployment localAgentDeployment
		if err := json.Unmarshal(data, &deployment); err != nil {
			return nil, "", fmt.Errorf("decode deployment %s: %w", entry.Name(), err)
		}
		if deployment.Manifest.Metadata.Name == name && (project == "" || deployment.Manifest.Metadata.Project == project) {
			matches = append(matches, path)
		}
	}
	if len(matches) == 0 {
		return nil, "", fmt.Errorf("agent %q is not deployed locally", name)
	}
	if len(matches) > 1 {
		return nil, "", fmt.Errorf("agent %q is ambiguous; use --project", name)
	}
	path := matches[0]
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, "", err
	}
	var deployment localAgentDeployment
	if err := json.Unmarshal(data, &deployment); err != nil {
		return nil, "", err
	}
	return &deployment, strings.TrimSuffix(path, ".json") + ".log", nil
}

func appendInvocationLog(path string, entry agentInvocationLog) error {
	file, err := os.OpenFile(path, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		return fmt.Errorf("open invocation log: %w", err)
	}
	defer file.Close()
	data, err := json.Marshal(entry)
	if err != nil {
		return fmt.Errorf("encode invocation log: %w", err)
	}
	_, err = fmt.Fprintln(file, string(data))
	return err
}

func readInvocationLog(path string) ([]agentInvocationLog, error) {
	file, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	var entries []agentInvocationLog
	scanner := bufio.NewScanner(file)
	for scanner.Scan() {
		var entry agentInvocationLog
		if err := json.Unmarshal(scanner.Bytes(), &entry); err != nil {
			return nil, err
		}
		entries = append(entries, entry)
	}
	return entries, scanner.Err()
}
