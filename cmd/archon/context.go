package main

import (
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

type cliContext struct {
	APIURL string `json:"apiUrl"`
	Token  string `json:"token,omitempty"`
}

type cliContextStore struct {
	Current string                `json:"current,omitempty"`
	Items   map[string]cliContext `json:"contexts"`
}

func contextPath() string { return filepath.Join(".archon", "contexts.json") }

func loadContextStore() (cliContextStore, error) {
	data, err := os.ReadFile(contextPath())
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return cliContextStore{Items: map[string]cliContext{}}, nil
		}
		return cliContextStore{}, fmt.Errorf("read context store: %w", err)
	}
	var store cliContextStore
	if err := json.Unmarshal(data, &store); err != nil {
		return cliContextStore{}, fmt.Errorf("decode context store: %w", err)
	}
	if store.Items == nil {
		store.Items = map[string]cliContext{}
	}
	return store, nil
}

func saveContextStore(store cliContextStore) error {
	if err := os.MkdirAll(".archon", 0o700); err != nil {
		return fmt.Errorf("create context directory: %w", err)
	}
	_ = os.Chmod(".archon", 0o700)
	data, err := json.MarshalIndent(store, "", "  ")
	if err != nil {
		return fmt.Errorf("encode context store: %w", err)
	}
	if err := os.WriteFile(contextPath(), data, 0o600); err != nil {
		return fmt.Errorf("write context store: %w", err)
	}
	return nil
}

func contextSet(args []string) error {
	flags := flag.NewFlagSet("context set", flag.ContinueOnError)
	flags.SetOutput(os.Stderr)
	apiURL := flags.String("api-url", "", "Archon API endpoint")
	token := flags.String("token", "", "bearer token")
	if err := flags.Parse(projectFlagArgs(args)); err != nil {
		return err
	}
	if flags.NArg() != 1 {
		return errors.New("usage: archon context set <name> --api-url <url> [--token <token>]")
	}
	if strings.TrimSpace(*apiURL) == "" {
		return errors.New("--api-url is required")
	}
	store, err := loadContextStore()
	if err != nil {
		return err
	}
	store.Items[flags.Arg(0)] = cliContext{APIURL: strings.TrimRight(*apiURL, "/"), Token: *token}
	store.Current = flags.Arg(0)
	if err := saveContextStore(store); err != nil {
		return err
	}
	fmt.Printf("saved context %q and selected it\n", flags.Arg(0))
	return nil
}

func contextGet(args []string) error {
	flags := flag.NewFlagSet("context get", flag.ContinueOnError)
	flags.SetOutput(os.Stderr)
	if err := flags.Parse(args); err != nil {
		return err
	}
	if flags.NArg() > 1 {
		return errors.New("usage: archon context get [name]")
	}
	store, err := loadContextStore()
	if err != nil {
		return err
	}
	name := store.Current
	if flags.NArg() == 1 {
		name = flags.Arg(0)
	}
	value, ok := store.Items[name]
	if !ok {
		return fmt.Errorf("context %q is not configured", name)
	}
	return printJSON(map[string]any{"name": name, "current": name == store.Current, "apiUrl": value.APIURL})
}

func contextList(args []string) error {
	if len(args) != 0 {
		return errors.New("usage: archon context list")
	}
	store, err := loadContextStore()
	if err != nil {
		return err
	}
	names := make([]string, 0, len(store.Items))
	for name := range store.Items {
		names = append(names, name)
	}
	sort.Strings(names)
	items := make([]map[string]any, 0, len(names))
	for _, name := range names {
		items = append(items, map[string]any{"name": name, "current": name == store.Current, "apiUrl": store.Items[name].APIURL})
	}
	return printJSON(items)
}

func loadSelectedContext(name string) (cliContext, error) {
	store, err := loadContextStore()
	if err != nil {
		return cliContext{}, err
	}
	if name == "" {
		name = store.Current
	}
	value, ok := store.Items[name]
	if !ok {
		return cliContext{}, fmt.Errorf("context %q is not configured", name)
	}
	return value, nil
}
