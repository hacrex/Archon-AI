package main

import (
	"fmt"
	"io"
	"sort"
	"strings"

	"github.com/hacrex/Archon-AI/internal/version"
)

type cliCommand struct {
	Name    string
	Summary string
	Run     func(args []string) error
}

type cliCommandSet struct {
	commands map[string]cliCommand
}

func newCLICommandSet() cliCommandSet {
	return cliCommandSet{commands: map[string]cliCommand{
		"version":        {Name: "version", Summary: "print CLI version", Run: commandVersion},
		"install":        {Name: "install", Summary: "create the product database and first administrator", Run: install},
		"bootstrap-user": {Name: "bootstrap-user", Summary: "create the first active user and organization owner", Run: bootstrapUser},
		"doctor":         {Name: "doctor", Summary: "check local prerequisites and workspace readiness", Run: doctor},
		"dev":            {Name: "dev", Summary: "start the local Compose stack", Run: dev},
		"dev down":       {Name: "dev down", Summary: "stop the local Compose stack", Run: devDown},
		"init":           {Name: "init", Summary: "scaffold a new project", Run: initProject},
		"project":        {Name: "project", Summary: "manage projects", Run: plannedCommand("project")},
		"project create": {Name: "project create", Summary: "create a project", Run: projectCreate},
		"project get":    {Name: "project get", Summary: "get a project", Run: projectGet},
		"project delete": {Name: "project delete", Summary: "delete a project", Run: projectDelete},
		"db":             {Name: "db", Summary: "manage vector databases", Run: plannedCommand("db")},
		"db create":      {Name: "db create", Summary: "create a vector database", Run: databaseCreate},
		"db get":         {Name: "db get", Summary: "get a vector database", Run: databaseGet},
		"db list":        {Name: "db list", Summary: "list vector databases", Run: databaseList},
		"db delete":      {Name: "db delete", Summary: "delete a vector database", Run: databaseDelete},
		"bucket":         {Name: "bucket", Summary: "manage buckets", Run: plannedCommand("bucket")},
		"agent":          {Name: "agent", Summary: "manage agent functions", Run: plannedCommand("agent")},
		"agent deploy":   {Name: "agent deploy", Summary: "deploy an agent function locally", Run: agentDeploy},
		"agent invoke":   {Name: "agent invoke", Summary: "invoke a deployed agent locally", Run: agentInvoke},
		"agent logs":     {Name: "agent logs", Summary: "show local agent invocation logs", Run: agentLogs},
		"deploy":         {Name: "deploy", Summary: "deploy an agent function", Run: plannedCommand("deploy")},
		"logs":           {Name: "logs", Summary: "stream function logs", Run: plannedCommand("logs")},
	}}
}

func commandVersion(_ []string) error {
	fmt.Println(version.Get("archon"))
	return nil
}

func plannedCommand(name string) func([]string) error {
	return func(_ []string) error {
		return fmt.Errorf("%s is not implemented yet", name)
	}
}

func (set cliCommandSet) execute(args []string, out, errOut io.Writer) int {
	if len(args) == 0 || args[0] == "help" || args[0] == "--help" || args[0] == "-h" {
		writeCLIUsage(out, set.commands)
		return 0
	}
	name := args[0]
	commandArgs := args[1:]
	if name == "dev" && len(commandArgs) > 0 && commandArgs[0] == "down" {
		name = "dev down"
		commandArgs = commandArgs[1:]
	}
	if name == "project" && len(commandArgs) > 0 {
		name = "project " + commandArgs[0]
		commandArgs = commandArgs[1:]
	}
	if name == "db" && len(commandArgs) > 0 {
		name = "db " + commandArgs[0]
		commandArgs = commandArgs[1:]
	}
	if name == "agent" && len(commandArgs) > 0 {
		name = "agent " + commandArgs[0]
		commandArgs = commandArgs[1:]
	}
	command, ok := set.commands[name]
	if !ok {
		fmt.Fprintf(errOut, "archon: unknown command %q\n\n", strings.Join(args, " "))
		writeCLIUsage(errOut, set.commands)
		return 1
	}
	if err := command.Run(commandArgs); err != nil {
		fmt.Fprintf(errOut, "archon %s: %v\n", command.Name, err)
		if strings.Contains(err.Error(), "not implemented yet") {
			return 2
		}
		return 1
	}
	return 0
}

func writeCLIUsage(out io.Writer, commands map[string]cliCommand) {
	fmt.Fprintln(out, "archon: CLI for Archon AI")
	fmt.Fprintln(out, "\nUsage:\n  archon <command> [args]\n\nCommands:")
	names := make([]string, 0, len(commands))
	for name := range commands {
		names = append(names, name)
	}
	sort.Strings(names)
	for _, name := range names {
		fmt.Fprintf(out, "  %-16s %s\n", name, commands[name].Summary)
	}
	fmt.Fprintln(out, "\nUse `archon help` to show this list.")
}
