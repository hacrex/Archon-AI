package main

import (
	"errors"
	"flag"
	"fmt"
	"os"
	"sort"
	"strings"
)

func completion(args []string) error {
	flags := flag.NewFlagSet("completion", flag.ContinueOnError)
	flags.SetOutput(os.Stderr)
	if err := flags.Parse(args); err != nil {
		return err
	}
	if flags.NArg() != 1 {
		return errors.New("usage: archon completion <bash|zsh|fish>")
	}
	commands := []string{"version", "install", "bootstrap-user", "doctor", "dev", "dev down", "init", "project", "project create", "project get", "project delete", "db", "db create", "db get", "db list", "db delete", "agent", "agent deploy", "agent invoke", "agent logs", "context", "context set", "context get", "context list", "completion"}
	sort.Strings(commands)
	switch flags.Arg(0) {
	case "bash":
		fmt.Printf("_archon_complete() {\n  local cur=\"${COMP_WORDS[COMP_CWORD]}\"\n  COMPREPLY=( $(compgen -W %q -- \"$cur\") )\n}\ncomplete -F _archon_complete archon\n", strings.Join(commands, " "))
	case "zsh":
		fmt.Printf("#compdef archon\n_arguments '1:command:(%s)'\n", strings.Join(commands, " "))
	case "fish":
		for _, command := range commands {
			fmt.Printf("complete -c archon -f -a %q\n", command)
		}
	default:
		return fmt.Errorf("unsupported shell %q; use bash, zsh, or fish", flags.Arg(0))
	}
	return nil
}
