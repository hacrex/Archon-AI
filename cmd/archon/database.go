package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"strings"

	"github.com/hacrex/Archon-AI/internal/api"
)

func databaseCreate(args []string) error {
	flags := flag.NewFlagSet("db create", flag.ContinueOnError)
	flags.SetOutput(os.Stderr)
	project := flags.String("project", "", "owning project name")
	engine := flags.String("engine", "qdrant", "database engine")
	version := flags.String("version", "", "engine version")
	plan := flags.String("plan", "standard-2", "resource plan")
	storage := flags.String("storage", "20Gi", "storage size")
	replicas := flags.Int("replicas", 1, "replica count")
	shards := flags.Int("shards", 1, "shard count")
	exposure := flags.String("exposure", "private", "network exposure: private, project, or public")
	apiURL := flags.String("api-url", envOr("ARCHON_API_URL", "http://127.0.0.1:8080"), "Archon API endpoint")
	token := flags.String("token", os.Getenv("ARCHON_API_TOKEN"), "bearer token; defaults to ARCHON_API_TOKEN")
	if err := flags.Parse(projectFlagArgs(args)); err != nil {
		return err
	}
	if flags.NArg() != 1 {
		return errors.New("usage: archon db create <name> --project <project>")
	}
	if strings.TrimSpace(*project) == "" {
		return errors.New("--project is required")
	}
	_ = apiURL
	_ = token
	instance := api.DatabaseInstance{
		APIVersion: api.APIVersion,
		Kind:       "DatabaseInstance",
		Metadata:   api.Metadata{Name: flags.Arg(0), Project: *project},
		Spec: api.DatabaseSpec{
			Engine: *engine, Version: *version, Plan: *plan, Replicas: *replicas, Shards: *shards,
			Storage: api.StorageSpec{Size: *storage}, Network: api.NetworkSpec{Exposure: *exposure},
		},
	}
	instance.Normalize()
	if err := instance.Validate(); err != nil {
		return err
	}
	client, err := newArchonAPIClient(flags)
	if err != nil {
		return err
	}
	var created api.DatabaseInstance
	_, err = client.do(context.Background(), http.MethodPost, databasePath(*project, ""), &instance, &created)
	if err != nil {
		return err
	}
	return printDatabase(created)
}

func databaseGet(args []string) error {
	flags := flag.NewFlagSet("db get", flag.ContinueOnError)
	flags.SetOutput(os.Stderr)
	project := flags.String("project", "", "owning project name")
	apiURL := flags.String("api-url", envOr("ARCHON_API_URL", "http://127.0.0.1:8080"), "Archon API endpoint")
	token := flags.String("token", os.Getenv("ARCHON_API_TOKEN"), "bearer token; defaults to ARCHON_API_TOKEN")
	if err := flags.Parse(projectFlagArgs(args)); err != nil {
		return err
	}
	if flags.NArg() != 1 {
		return errors.New("usage: archon db get <name> --project <project>")
	}
	if strings.TrimSpace(*project) == "" {
		return errors.New("--project is required")
	}
	_ = apiURL
	_ = token
	client, err := newArchonAPIClient(flags)
	if err != nil {
		return err
	}
	var instance api.DatabaseInstance
	_, err = client.do(context.Background(), http.MethodGet, databasePath(*project, flags.Arg(0)), nil, &instance)
	if err != nil {
		return err
	}
	return printDatabase(instance)
}

func databaseList(args []string) error {
	flags := flag.NewFlagSet("db list", flag.ContinueOnError)
	flags.SetOutput(os.Stderr)
	project := flags.String("project", "", "owning project name")
	apiURL := flags.String("api-url", envOr("ARCHON_API_URL", "http://127.0.0.1:8080"), "Archon API endpoint")
	token := flags.String("token", os.Getenv("ARCHON_API_TOKEN"), "bearer token; defaults to ARCHON_API_TOKEN")
	if err := flags.Parse(args); err != nil {
		return err
	}
	if flags.NArg() != 0 {
		return errors.New("usage: archon db list --project <project>")
	}
	if strings.TrimSpace(*project) == "" {
		return errors.New("--project is required")
	}
	_ = apiURL
	_ = token
	client, err := newArchonAPIClient(flags)
	if err != nil {
		return err
	}
	var response struct {
		Items []api.DatabaseInstance `json:"items"`
	}
	_, err = client.do(context.Background(), http.MethodGet, databasePath(*project, ""), nil, &response)
	if err != nil {
		return err
	}
	return printJSON(response.Items)
}

func databaseDelete(args []string) error {
	flags := flag.NewFlagSet("db delete", flag.ContinueOnError)
	flags.SetOutput(os.Stderr)
	project := flags.String("project", "", "owning project name")
	apiURL := flags.String("api-url", envOr("ARCHON_API_URL", "http://127.0.0.1:8080"), "Archon API endpoint")
	token := flags.String("token", os.Getenv("ARCHON_API_TOKEN"), "bearer token; defaults to ARCHON_API_TOKEN")
	if err := flags.Parse(projectFlagArgs(args)); err != nil {
		return err
	}
	if flags.NArg() != 1 {
		return errors.New("usage: archon db delete <name> --project <project>")
	}
	if strings.TrimSpace(*project) == "" {
		return errors.New("--project is required")
	}
	_ = apiURL
	_ = token
	client, err := newArchonAPIClient(flags)
	if err != nil {
		return err
	}
	name := flags.Arg(0)
	var instance api.DatabaseInstance
	_, err = client.do(context.Background(), http.MethodGet, databasePath(*project, name), nil, &instance)
	if err != nil {
		return fmt.Errorf("read database before deletion: %w", err)
	}
	if instance.Metadata.Generation < 1 {
		return errors.New("API returned a database without a valid generation")
	}
	_, err = client.doWithHeaders(context.Background(), http.MethodDelete, databasePath(*project, name), nil, map[string]string{"If-Match": fmt.Sprintf(`"%d"`, instance.Metadata.Generation)}, nil)
	if err != nil {
		return err
	}
	fmt.Printf("deleted database %q from project %q (generation %d)\n", name, *project, instance.Metadata.Generation)
	return nil
}

func databasePath(project, name string) string {
	path := "/v1/projects/" + url.PathEscape(project) + "/databases"
	if name != "" {
		path += "/" + url.PathEscape(name)
	}
	return path
}

func printDatabase(instance api.DatabaseInstance) error {
	return printJSON(instance)
}
