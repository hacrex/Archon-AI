package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/hacrex/Archon-AI/internal/api"
)

type archonAPIClient struct {
	baseURL string
	token   string
	http    *http.Client
}

func newArchonAPIClient(flags *flag.FlagSet) (*archonAPIClient, error) {
	endpoint := envOr("ARCHON_API_URL", "http://127.0.0.1:8080")
	token := os.Getenv("ARCHON_API_TOKEN")
	flags.Visit(func(f *flag.Flag) {
		if f.Name == "api-url" {
			endpoint = f.Value.String()
		}
		if f.Name == "token" {
			token = f.Value.String()
		}
	})
	parsed, err := url.Parse(strings.TrimRight(strings.TrimSpace(endpoint), "/"))
	if err != nil || parsed.Scheme == "" || parsed.Host == "" {
		return nil, fmt.Errorf("invalid API endpoint %q", endpoint)
	}
	return &archonAPIClient{baseURL: strings.TrimRight(endpoint, "/"), token: strings.TrimSpace(token), http: &http.Client{Timeout: 30 * time.Second}}, nil
}

func (c *archonAPIClient) do(ctx context.Context, method, path string, body any, result any) (http.Header, error) {
	var reader io.Reader
	if body != nil {
		data, err := json.Marshal(body)
		if err != nil {
			return nil, fmt.Errorf("encode request: %w", err)
		}
		reader = bytes.NewReader(data)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.baseURL+path, reader)
	if err != nil {
		return nil, fmt.Errorf("create API request: %w", err)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if c.token != "" {
		req.Header.Set("Authorization", "Bearer "+c.token)
	}
	req.Header.Set("X-Request-ID", fmt.Sprintf("cli-%d", time.Now().UnixNano()))
	response, err := c.http.Do(req)
	if err != nil {
		return nil, fmt.Errorf("request API: %w", err)
	}
	defer response.Body.Close()
	data, err := io.ReadAll(io.LimitReader(response.Body, 1<<20+1))
	if err != nil {
		return nil, fmt.Errorf("read API response: %w", err)
	}
	if len(data) > 1<<20 {
		return nil, errors.New("API response exceeds 1 MiB")
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		var apiError struct {
			Code      string `json:"code"`
			Error     string `json:"error"`
			RequestID string `json:"requestId"`
		}
		if json.Unmarshal(data, &apiError) == nil && apiError.Error != "" {
			message := apiError.Error
			if apiError.Code != "" {
				message = apiError.Code + ": " + message
			}
			if apiError.RequestID != "" {
				message += " (request " + apiError.RequestID + ")"
			}
			return nil, fmt.Errorf("API %s: %s", response.Status, message)
		}
		return nil, fmt.Errorf("API %s: %s", response.Status, strings.TrimSpace(string(data)))
	}
	if result != nil && len(bytes.TrimSpace(data)) > 0 {
		if err := json.Unmarshal(data, result); err != nil {
			return nil, fmt.Errorf("decode API response: %w", err)
		}
	}
	return response.Header, nil
}

func projectCreate(args []string) error {
	flags := flag.NewFlagSet("project create", flag.ContinueOnError)
	flags.SetOutput(os.Stderr)
	displayName := flags.String("display-name", "", "human-readable project name")
	description := flags.String("description", "", "project description")
	environment := flags.String("environment", "dev", "project environment: dev, staging, or prod")
	region := flags.String("region", "local", "project region")
	apiURL := flags.String("api-url", envOr("ARCHON_API_URL", "http://127.0.0.1:8080"), "Archon API endpoint")
	token := flags.String("token", os.Getenv("ARCHON_API_TOKEN"), "bearer token; defaults to ARCHON_API_TOKEN")
	if err := flags.Parse(projectFlagArgs(args)); err != nil {
		return err
	}
	if flags.NArg() != 1 {
		return errors.New("usage: archon project create <name> --display-name <display-name>")
	}
	if strings.TrimSpace(*displayName) == "" {
		return errors.New("--display-name is required")
	}
	_ = apiURL
	_ = token
	client, err := newArchonAPIClient(flags)
	if err != nil {
		return err
	}
	project := api.Project{APIVersion: api.APIVersion, Kind: "Project", Metadata: api.Metadata{Name: flags.Arg(0)}, Spec: api.ProjectSpec{DisplayName: *displayName, Description: *description, Environment: *environment, Region: *region}}
	project.Normalize()
	if err := project.Validate(); err != nil {
		return err
	}
	var created api.Project
	_, err = client.do(context.Background(), http.MethodPost, "/v1/projects", &project, &created)
	if err != nil {
		return err
	}
	return printProject(created)
}

func projectGet(args []string) error {
	flags := flag.NewFlagSet("project get", flag.ContinueOnError)
	flags.SetOutput(os.Stderr)
	apiURL := flags.String("api-url", envOr("ARCHON_API_URL", "http://127.0.0.1:8080"), "Archon API endpoint")
	token := flags.String("token", os.Getenv("ARCHON_API_TOKEN"), "bearer token; defaults to ARCHON_API_TOKEN")
	if err := flags.Parse(projectFlagArgs(args)); err != nil {
		return err
	}
	if flags.NArg() != 1 {
		return errors.New("usage: archon project get <name>")
	}
	_ = apiURL
	_ = token
	client, err := newArchonAPIClient(flags)
	if err != nil {
		return err
	}
	var project api.Project
	_, err = client.do(context.Background(), http.MethodGet, "/v1/projects/"+url.PathEscape(flags.Arg(0)), nil, &project)
	if err != nil {
		return err
	}
	return printProject(project)
}

func projectDelete(args []string) error {
	flags := flag.NewFlagSet("project delete", flag.ContinueOnError)
	flags.SetOutput(os.Stderr)
	apiURL := flags.String("api-url", envOr("ARCHON_API_URL", "http://127.0.0.1:8080"), "Archon API endpoint")
	token := flags.String("token", os.Getenv("ARCHON_API_TOKEN"), "bearer token; defaults to ARCHON_API_TOKEN")
	if err := flags.Parse(projectFlagArgs(args)); err != nil {
		return err
	}
	if flags.NArg() != 1 {
		return errors.New("usage: archon project delete <name>")
	}
	_ = apiURL
	_ = token
	client, err := newArchonAPIClient(flags)
	if err != nil {
		return err
	}
	name := flags.Arg(0)
	var project api.Project
	_, err = client.do(context.Background(), http.MethodGet, "/v1/projects/"+url.PathEscape(name), nil, &project)
	if err != nil {
		return fmt.Errorf("read project before deletion: %w", err)
	}
	generation := project.Metadata.Generation
	if generation < 1 {
		return errors.New("API returned a project without a valid generation")
	}
	// The API requires If-Match to prevent deleting a resource changed after the read.
	response, err := client.doWithHeaders(context.Background(), http.MethodDelete, "/v1/projects/"+url.PathEscape(name), nil, map[string]string{"If-Match": fmt.Sprintf(`"%d"`, generation)}, nil)
	if err != nil {
		return err
	}
	_ = response
	fmt.Printf("deleted project %q (generation %d)\n", name, generation)
	return nil
}

func (c *archonAPIClient) doWithHeaders(ctx context.Context, method, path string, body any, headers map[string]string, result any) (http.Header, error) {
	var reader io.Reader
	if body != nil {
		data, err := json.Marshal(body)
		if err != nil {
			return nil, fmt.Errorf("encode request: %w", err)
		}
		reader = bytes.NewReader(data)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.baseURL+path, reader)
	if err != nil {
		return nil, fmt.Errorf("create API request: %w", err)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if c.token != "" {
		req.Header.Set("Authorization", "Bearer "+c.token)
	}
	for key, value := range headers {
		req.Header.Set(key, value)
	}
	return c.doRequest(req, result)
}

func (c *archonAPIClient) doRequest(req *http.Request, result any) (http.Header, error) {
	response, err := c.http.Do(req)
	if err != nil {
		return nil, fmt.Errorf("request API: %w", err)
	}
	defer response.Body.Close()
	data, err := io.ReadAll(io.LimitReader(response.Body, 1<<20+1))
	if err != nil {
		return nil, fmt.Errorf("read API response: %w", err)
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return nil, fmt.Errorf("API %s: %s", response.Status, strings.TrimSpace(string(data)))
	}
	if result != nil && len(bytes.TrimSpace(data)) > 0 {
		if err := json.Unmarshal(data, result); err != nil {
			return nil, fmt.Errorf("decode API response: %w", err)
		}
	}
	return response.Header, nil
}

func printProject(project api.Project) error {
	return printJSON(project)
}

func printJSON(value any) error {
	data, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		return fmt.Errorf("encode JSON response: %w", err)
	}
	fmt.Println(string(data))
	return nil
}

func projectFlagArgs(args []string) []string {
	if len(args) == 0 || strings.HasPrefix(args[0], "-") {
		return args
	}
	result := append([]string(nil), args[1:]...)
	return append(result, args[0])
}
