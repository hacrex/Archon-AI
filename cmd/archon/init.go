package main

import (
	"errors"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

var initNamePattern = regexp.MustCompile(`^[a-z0-9]([-a-z0-9]*[a-z0-9])?$`)

func initProject(args []string) error {
	flags := flag.NewFlagSet("init", flag.ContinueOnError)
	flags.SetOutput(os.Stderr)
	name := flags.String("name", "", "project name; defaults to the target directory name")
	force := flags.Bool("force", false, "overwrite files created by archon init")
	if err := flags.Parse(args); err != nil {
		return err
	}
	if flags.NArg() > 1 {
		return errors.New("init accepts at most one target directory")
	}

	target := "."
	if flags.NArg() == 1 {
		target = flags.Arg(0)
	}
	absoluteTarget, err := filepath.Abs(target)
	if err != nil {
		return fmt.Errorf("resolve target directory: %w", err)
	}
	projectName := *name
	if projectName == "" {
		projectName = filepath.Base(absoluteTarget)
	}
	projectName, err = normalizeInitName(projectName)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(absoluteTarget, 0o755); err != nil {
		return fmt.Errorf("create target directory: %w", err)
	}

	files := map[string]string{
		"project.yaml": initProjectManifest(projectName),
		"agent.yaml":   initAgentManifest(projectName),
		"app.py":       initAgentSource(),
		"README.md":    initProjectREADME(projectName),
		".gitignore":   ".archon/\n__pycache__/\n.venv/\n",
	}
	for name, content := range files {
		path := filepath.Join(absoluteTarget, name)
		if !*force {
			if _, err := os.Stat(path); err == nil {
				return fmt.Errorf("refusing to overwrite %s; use --force to replace scaffold files", path)
			} else if !errors.Is(err, os.ErrNotExist) {
				return fmt.Errorf("inspect %s: %w", path, err)
			}
		}
		if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
			return fmt.Errorf("write %s: %w", path, err)
		}
	}
	fmt.Printf("initialized Archon project %q in %s\n", projectName, absoluteTarget)
	fmt.Printf("next: cd %s && archon dev\n", target)
	return nil
}

func normalizeInitName(value string) (string, error) {
	value = strings.ToLower(strings.TrimSpace(value))
	value = strings.ReplaceAll(value, "_", "-")
	if !initNamePattern.MatchString(value) {
		return "", fmt.Errorf("project name %q must match %s", value, initNamePattern.String())
	}
	return value, nil
}

func initProjectManifest(name string) string {
	return fmt.Sprintf(`apiVersion: archon.dev/v1
kind: Project
metadata:
  name: %s
spec:
  displayName: %s
  environment: development
  region: local
`, name, name)
}

func initAgentManifest(project string) string {
	return fmt.Sprintf(`apiVersion: archon.dev/v1
kind: AgentFunction
metadata:
  name: %s-agent
  project: %s
spec:
  runtime: python3.12
  entrypoint: app:handle
  triggers:
    - http: { path: /chat, auth: project-key }
  resources: { cpu: "1", memory: 512Mi, timeout: 30s, concurrency: 1, gpu: 0 }
  isolation: trusted
`, project, project)
}

func initAgentSource() string {
	return `from archon import agent


@agent.handler
async def handle(req):
    return {"message": req.json.get("message", "hello from Archon")}
`
}

func initProjectREADME(name string) string {
	return fmt.Sprintf("# %s\n\n"+
		"This project was initialized by Archon. The agent uses the trusted local Python\n"+
		"runner for development; it is not a production security sandbox.\n\n"+
		"## Local workflow\n\n"+
		"```bash\n"+
		"archon dev\n"+
		"archon project create %s --display-name %q\n"+
		"archon agent deploy . --project %s --manifest agent.yaml\n"+
		"archon agent invoke %s-agent --data '{\"message\":\"hello\"}'\n"+
		"archon dev down\n"+
		"```\n\n"+
		"The generated manifests are declarative and can be committed with the project.\n",
		name, name, name, name, name)
}
