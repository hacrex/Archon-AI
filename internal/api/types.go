// Package api defines the declarative Archon AI resource types (v1).
package api

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"regexp"
	"strings"
	"time"
)

const APIVersion = "archon.dev/v1"

var (
	namePattern       = regexp.MustCompile(`^[a-z0-9]([-a-z0-9]*[a-z0-9])?$`)
	quantityPattern   = regexp.MustCompile(`^[0-9]+(m|Ki|Mi|Gi|Ti|Pi|Ei)?$`)
	entrypointPattern = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_.-]*:[A-Za-z_][A-Za-z0-9_.-]*$`)
	runtimePattern    = regexp.MustCompile(`^[a-z][a-z0-9._-]*$`)
	secretPattern     = regexp.MustCompile(`^[A-Z][A-Z0-9_]*$`)
	timeoutPattern    = regexp.MustCompile(`^[1-9][0-9]*(ms|s|m|h)$`)
)

type Metadata struct {
	UID         string            `json:"uid,omitempty" yaml:"uid,omitempty"`
	Name        string            `json:"name" yaml:"name"`
	Project     string            `json:"project,omitempty" yaml:"project,omitempty"`
	Labels      map[string]string `json:"labels,omitempty" yaml:"labels,omitempty"`
	Annotations map[string]string `json:"annotations,omitempty" yaml:"annotations,omitempty"`
	Generation  int64             `json:"generation,omitempty" yaml:"generation,omitempty"`
}

type Condition struct {
	Type               string    `json:"type" yaml:"type"`
	Status             string    `json:"status" yaml:"status"`
	Reason             string    `json:"reason,omitempty" yaml:"reason,omitempty"`
	Message            string    `json:"message,omitempty" yaml:"message,omitempty"`
	ObservedGeneration int64     `json:"observedGeneration,omitempty" yaml:"observedGeneration,omitempty"`
	LastTransitionTime time.Time `json:"lastTransitionTime,omitempty" yaml:"lastTransitionTime,omitempty"`
}

type ResourceStatus struct {
	Phase              string      `json:"phase" yaml:"phase"`
	ObservedGeneration int64       `json:"observedGeneration" yaml:"observedGeneration"`
	Conditions         []Condition `json:"conditions,omitempty" yaml:"conditions,omitempty"`
	Message            string      `json:"message,omitempty" yaml:"message,omitempty"`
	LastReconciledAt   *time.Time  `json:"lastReconciledAt,omitempty" yaml:"lastReconciledAt,omitempty"`
}

type Project struct {
	APIVersion string         `json:"apiVersion" yaml:"apiVersion"`
	Kind       string         `json:"kind" yaml:"kind"`
	Metadata   Metadata       `json:"metadata" yaml:"metadata"`
	Spec       ProjectSpec    `json:"spec" yaml:"spec"`
	Status     ResourceStatus `json:"status,omitempty" yaml:"status,omitempty"`
}

type ProjectSpec struct {
	DisplayName string  `json:"displayName" yaml:"displayName"`
	Description string  `json:"description,omitempty" yaml:"description,omitempty"`
	Environment string  `json:"environment,omitempty" yaml:"environment,omitempty"`
	Region      string  `json:"region,omitempty" yaml:"region,omitempty"`
	Quotas      *Quotas `json:"quotas,omitempty" yaml:"quotas,omitempty"`
}

type Quotas struct {
	CPU            string `json:"cpu,omitempty" yaml:"cpu,omitempty"`
	Memory         string `json:"memory,omitempty" yaml:"memory,omitempty"`
	Storage        string `json:"storage,omitempty" yaml:"storage,omitempty"`
	VectorPoints   int64  `json:"vectorPoints,omitempty" yaml:"vectorPoints,omitempty"`
	TokensPerMonth int64  `json:"tokensPerMonth,omitempty" yaml:"tokensPerMonth,omitempty"`
}

type DatabaseInstance struct {
	APIVersion string         `json:"apiVersion" yaml:"apiVersion"`
	Kind       string         `json:"kind" yaml:"kind"`
	Metadata   Metadata       `json:"metadata" yaml:"metadata"`
	Spec       DatabaseSpec   `json:"spec" yaml:"spec"`
	Status     ResourceStatus `json:"status,omitempty" yaml:"status,omitempty"`
}

type DatabaseSpec struct {
	Engine   string      `json:"engine" yaml:"engine"`
	Version  string      `json:"version,omitempty" yaml:"version,omitempty"`
	Plan     string      `json:"plan" yaml:"plan"`
	Replicas int         `json:"replicas,omitempty" yaml:"replicas,omitempty"`
	Shards   int         `json:"shards,omitempty" yaml:"shards,omitempty"`
	Storage  StorageSpec `json:"storage" yaml:"storage"`
	Backup   BackupSpec  `json:"backup,omitempty" yaml:"backup,omitempty"`
	Network  NetworkSpec `json:"network,omitempty" yaml:"network,omitempty"`
}

type StorageSpec struct {
	Class string `json:"class,omitempty" yaml:"class,omitempty"`
	Size  string `json:"size" yaml:"size"`
}

type BackupSpec struct {
	Schedule      string `json:"schedule,omitempty" yaml:"schedule,omitempty"`
	RetentionDays int    `json:"retentionDays,omitempty" yaml:"retentionDays,omitempty"`
	Target        string `json:"target,omitempty" yaml:"target,omitempty"`
}

type NetworkSpec struct {
	Exposure string `json:"exposure,omitempty" yaml:"exposure,omitempty"`
}

// AgentFunction remains part of the v1 public model while its runtime is being built.
type AgentFunction struct {
	APIVersion string            `json:"apiVersion" yaml:"apiVersion"`
	Kind       string            `json:"kind" yaml:"kind"`
	Metadata   Metadata          `json:"metadata" yaml:"metadata"`
	Spec       AgentFunctionSpec `json:"spec" yaml:"spec"`
}

type AgentFunctionSpec struct {
	Runtime    string         `json:"runtime" yaml:"runtime"`
	Entrypoint string         `json:"entrypoint" yaml:"entrypoint"`
	Source     *AgentSource   `json:"source,omitempty" yaml:"source,omitempty"`
	Triggers   []AgentTrigger `json:"triggers,omitempty" yaml:"triggers,omitempty"`
	Resources  AgentResources `json:"resources,omitempty" yaml:"resources,omitempty"`
	Isolation  string         `json:"isolation" yaml:"isolation"`
	Bindings   AgentBindings  `json:"bindings,omitempty" yaml:"bindings,omitempty"`
	Secrets    []string       `json:"secrets,omitempty" yaml:"secrets,omitempty"`
	Egress     *AgentEgress   `json:"egress,omitempty" yaml:"egress,omitempty"`
}

type AgentSource struct {
	Git string `json:"git" yaml:"git"`
	Ref string `json:"ref" yaml:"ref"`
}

type AgentTrigger struct {
	HTTP  *HTTPTrigger  `json:"http,omitempty" yaml:"http,omitempty"`
	Event *EventTrigger `json:"event,omitempty" yaml:"event,omitempty"`
}

type HTTPTrigger struct {
	Path string `json:"path" yaml:"path"`
	Auth string `json:"auth,omitempty" yaml:"auth,omitempty"`
}

type EventTrigger struct {
	Subject string `json:"subject" yaml:"subject"`
}

type AgentResources struct {
	CPU         string `json:"cpu,omitempty" yaml:"cpu,omitempty"`
	Memory      string `json:"memory,omitempty" yaml:"memory,omitempty"`
	Timeout     string `json:"timeout,omitempty" yaml:"timeout,omitempty"`
	Concurrency int    `json:"concurrency,omitempty" yaml:"concurrency,omitempty"`
	GPU         int    `json:"gpu,omitempty" yaml:"gpu,omitempty"`
}

type AgentBindings struct {
	Vector  []VectorBinding  `json:"vector,omitempty" yaml:"vector,omitempty"`
	Storage []StorageBinding `json:"storage,omitempty" yaml:"storage,omitempty"`
	Models  []ModelBinding   `json:"models,omitempty" yaml:"models,omitempty"`
	Tools   []ToolBinding    `json:"tools,omitempty" yaml:"tools,omitempty"`
}

type VectorBinding struct {
	Instance string `json:"instance" yaml:"instance"`
	Access   string `json:"access" yaml:"access"`
}

type StorageBinding struct {
	Bucket string `json:"bucket" yaml:"bucket"`
	Access string `json:"access" yaml:"access"`
}

type ModelBinding struct {
	Alias string `json:"alias" yaml:"alias"`
}

type ToolBinding struct {
	Name     string `json:"name" yaml:"name"`
	Approval string `json:"approval,omitempty" yaml:"approval,omitempty"`
}

type AgentEgress struct {
	Allow []string `json:"allow" yaml:"allow"`
}

type FieldError struct {
	Field   string `json:"field"`
	Message string `json:"message"`
}

func (e FieldError) Error() string { return e.Field + ": " + e.Message }

type ValidationErrors []FieldError

func (e ValidationErrors) Error() string {
	parts := make([]string, 0, len(e))
	for _, field := range e {
		parts = append(parts, field.Error())
	}
	return "validation failed: " + strings.Join(parts, "; ")
}

func (e ValidationErrors) Add(field, message string) ValidationErrors {
	return append(e, FieldError{Field: field, Message: message})
}

func (p *Project) Normalize() {
	if p.APIVersion == "" {
		p.APIVersion = APIVersion
	}
	if p.Kind == "" {
		p.Kind = "Project"
	}
	if p.Spec.Environment == "" {
		p.Spec.Environment = "dev"
	}
	if p.Spec.Region == "" {
		p.Spec.Region = "local"
	}
	if p.Metadata.Generation == 0 {
		p.Metadata.Generation = 1
	}
	if p.Status.Phase == "" {
		p.Status.Phase = "Pending"
	}
}

func (d *DatabaseInstance) Normalize() {
	if d.APIVersion == "" {
		d.APIVersion = APIVersion
	}
	if d.Kind == "" {
		d.Kind = "DatabaseInstance"
	}
	if d.Spec.Replicas == 0 {
		d.Spec.Replicas = 1
	}
	if d.Spec.Shards == 0 {
		d.Spec.Shards = 1
	}
	if d.Spec.Network.Exposure == "" {
		d.Spec.Network.Exposure = "private"
	}
	if d.Metadata.Generation == 0 {
		d.Metadata.Generation = 1
	}
	if d.Status.Phase == "" {
		d.Status.Phase = "Pending"
	}
}

func (p Project) Validate() error {
	var errs ValidationErrors
	if p.APIVersion != APIVersion {
		errs = errs.Add("apiVersion", "must be "+APIVersion)
	}
	if p.Kind != "Project" {
		errs = errs.Add("kind", "must be Project")
	}
	if !namePattern.MatchString(p.Metadata.Name) {
		errs = errs.Add("metadata.name", "must be a lowercase DNS-compatible name")
	}
	if strings.TrimSpace(p.Spec.DisplayName) == "" {
		errs = errs.Add("spec.displayName", "is required")
	}
	if p.Spec.Environment != "dev" && p.Spec.Environment != "staging" && p.Spec.Environment != "prod" {
		errs = errs.Add("spec.environment", "must be dev, staging, or prod")
	}
	if strings.TrimSpace(p.Spec.Region) == "" {
		errs = errs.Add("spec.region", "is required")
	}
	if p.Metadata.Generation < 1 {
		errs = errs.Add("metadata.generation", "must be positive")
	}
	if p.Spec.Quotas != nil {
		errs = validateQuantity(errs, "spec.quotas.cpu", p.Spec.Quotas.CPU)
		errs = validateQuantity(errs, "spec.quotas.memory", p.Spec.Quotas.Memory)
		errs = validateQuantity(errs, "spec.quotas.storage", p.Spec.Quotas.Storage)
		if p.Spec.Quotas.VectorPoints < 0 {
			errs = errs.Add("spec.quotas.vectorPoints", "must not be negative")
		}
		if p.Spec.Quotas.TokensPerMonth < 0 {
			errs = errs.Add("spec.quotas.tokensPerMonth", "must not be negative")
		}
	}
	if len(errs) > 0 {
		return errs
	}
	return nil
}

func (d DatabaseInstance) Validate() error {
	var errs ValidationErrors
	if d.APIVersion != APIVersion {
		errs = errs.Add("apiVersion", "must be "+APIVersion)
	}
	if d.Kind != "DatabaseInstance" {
		errs = errs.Add("kind", "must be DatabaseInstance")
	}
	if !namePattern.MatchString(d.Metadata.Name) {
		errs = errs.Add("metadata.name", "must be a lowercase DNS-compatible name")
	}
	if !namePattern.MatchString(d.Metadata.Project) {
		errs = errs.Add("metadata.project", "must be a lowercase DNS-compatible project name")
	}
	if !validEngine(d.Spec.Engine) {
		errs = errs.Add("spec.engine", "must be qdrant, chroma, weaviate, milvus, pgvector, or scylladb")
	}
	if strings.TrimSpace(d.Spec.Plan) == "" {
		errs = errs.Add("spec.plan", "is required")
	}
	if d.Spec.Replicas < 1 {
		errs = errs.Add("spec.replicas", "must be positive")
	}
	if d.Spec.Shards < 1 {
		errs = errs.Add("spec.shards", "must be positive")
	}
	if !quantityPattern.MatchString(d.Spec.Storage.Size) {
		errs = errs.Add("spec.storage.size", "must be a quantity such as 20Gi")
	}
	if d.Spec.Backup.RetentionDays < 0 {
		errs = errs.Add("spec.backup.retentionDays", "must not be negative")
	}
	if d.Spec.Network.Exposure != "private" && d.Spec.Network.Exposure != "project" && d.Spec.Network.Exposure != "public" {
		errs = errs.Add("spec.network.exposure", "must be private, project, or public")
	}
	if d.Metadata.Generation < 1 {
		errs = errs.Add("metadata.generation", "must be positive")
	}
	if len(errs) > 0 {
		return errs
	}
	return nil
}

func (f AgentFunctionSpec) Validate() error {
	var errs ValidationErrors
	if !runtimePattern.MatchString(f.Runtime) {
		errs = errs.Add("spec.runtime", "must be a runtime identifier such as python3.12")
	} else if f.Runtime != "python3.12" {
		errs = errs.Add("spec.runtime", "must be python3.12 in the local Phase 1 runtime")
	}
	if !entrypointPattern.MatchString(f.Entrypoint) {
		errs = errs.Add("spec.entrypoint", "must use the module:function form")
	}
	if f.Source != nil && (strings.TrimSpace(f.Source.Git) == "" || strings.TrimSpace(f.Source.Ref) == "") {
		errs = errs.Add("spec.source", "git and ref are required when source is configured")
	}
	if len(f.Triggers) == 0 {
		errs = errs.Add("spec.triggers", "must contain at least one HTTP or event trigger")
	}
	for i, trigger := range f.Triggers {
		field := fmt.Sprintf("spec.triggers[%d]", i)
		if (trigger.HTTP == nil) == (trigger.Event == nil) {
			errs = errs.Add(field, "must contain exactly one HTTP or event trigger")
			continue
		}
		if trigger.HTTP != nil {
			if !strings.HasPrefix(trigger.HTTP.Path, "/") || strings.TrimSpace(trigger.HTTP.Path) == "/" {
				errs = errs.Add(field+".http.path", "must be a non-root path beginning with /")
			}
			if trigger.HTTP.Auth != "" && trigger.HTTP.Auth != "none" && trigger.HTTP.Auth != "project-key" && trigger.HTTP.Auth != "session" {
				errs = errs.Add(field+".http.auth", "must be none, project-key, or session")
			}
		}
		if trigger.Event != nil && strings.TrimSpace(trigger.Event.Subject) == "" {
			errs = errs.Add(field+".event.subject", "is required")
		}
	}
	errs = validateAgentResources(errs, f.Resources)
	if f.Isolation != "trusted" && f.Isolation != "sandbox" && f.Isolation != "gvisor" && f.Isolation != "microvm" {
		errs = errs.Add("spec.isolation", "must be trusted, sandbox, gvisor, or microvm")
	}
	for i, binding := range f.Bindings.Vector {
		errs = validateBindingAccess(errs, fmt.Sprintf("spec.bindings.vector[%d]", i), binding.Instance, binding.Access)
	}
	for i, binding := range f.Bindings.Storage {
		errs = validateBindingAccess(errs, fmt.Sprintf("spec.bindings.storage[%d]", i), binding.Bucket, binding.Access)
	}
	for i, binding := range f.Bindings.Models {
		if strings.TrimSpace(binding.Alias) == "" {
			errs = errs.Add(fmt.Sprintf("spec.bindings.models[%d].alias", i), "is required")
		}
	}
	for i, binding := range f.Bindings.Tools {
		field := fmt.Sprintf("spec.bindings.tools[%d]", i)
		if strings.TrimSpace(binding.Name) == "" {
			errs = errs.Add(field+".name", "is required")
		}
		if binding.Approval != "" && binding.Approval != "none" && binding.Approval != "required" {
			errs = errs.Add(field+".approval", "must be none or required")
		}
	}
	for i, secret := range f.Secrets {
		if !secretPattern.MatchString(secret) {
			errs = errs.Add(fmt.Sprintf("spec.secrets[%d]", i), "must be an uppercase environment variable name")
		}
	}
	if f.Egress != nil && f.Egress.Allow == nil {
		errs = errs.Add("spec.egress.allow", "is required when egress is configured")
	}
	if len(errs) > 0 {
		return errs
	}
	return nil
}

func validateAgentResources(errs ValidationErrors, resources AgentResources) ValidationErrors {
	errs = validateQuantity(errs, "spec.resources.cpu", resources.CPU)
	errs = validateQuantity(errs, "spec.resources.memory", resources.Memory)
	if resources.Timeout != "" && !timeoutPattern.MatchString(resources.Timeout) {
		errs = errs.Add("spec.resources.timeout", "must be a positive duration such as 300s")
	}
	if resources.Concurrency < 0 {
		errs = errs.Add("spec.resources.concurrency", "must not be negative")
	}
	if resources.GPU < 0 {
		errs = errs.Add("spec.resources.gpu", "must not be negative")
	}
	return errs
}

func validateBindingAccess(errs ValidationErrors, field, name, access string) ValidationErrors {
	if strings.TrimSpace(name) == "" {
		errs = errs.Add(field, "resource name is required")
	}
	if access != "read" && access != "read-write" {
		errs = errs.Add(field+".access", "must be read or read-write")
	}
	return errs
}

func DecodeStrict(data []byte, dst any) error {
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil {
		return fmt.Errorf("decode resource: %w", err)
	}
	var extra any
	if err := dec.Decode(&extra); err != io.EOF {
		return fmt.Errorf("decode resource: trailing data")
	}
	return nil
}

func validateQuantity(errs ValidationErrors, field, value string) ValidationErrors {
	if value != "" && !quantityPattern.MatchString(value) {
		return errs.Add(field, "must be a quantity such as 1 or 8Gi")
	}
	return errs
}

func validEngine(value string) bool {
	switch value {
	case "qdrant", "chroma", "weaviate", "milvus", "pgvector", "scylladb":
		return true
	}
	return false
}

func EncodeSpec(value any) ([]byte, error)    { return json.Marshal(value) }
func DecodeSpec(data []byte, value any) error { return json.Unmarshal(data, value) }
