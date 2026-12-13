export function buildOpenApiSpec({ serverUrl = 'http://localhost:3000' } = {}) {
  const bearerSecurity = [{ bearerAuth: [] }];
  const projectParam = {
    name: 'name',
    in: 'path',
    required: true,
    schema: { type: 'string' },
    description: 'Project slug',
  };

  return {
    openapi: '3.1.0',
    info: {
      title: 'Archon AI Control Plane API',
      version: '0.1.0-dev',
      description:
        'Self-hostable AI infrastructure control plane for vector databases, object storage, isolated agent functions, model gateway routing, Knowledge/RAG pipelines, Tools & MCP servers, Guardrails & single-use approvals, and tracing/evaluations.',
    },
    servers: [{ url: serverUrl }],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          description: 'Session token or personal API key issued via /v1/auth/login or /v1/auth/api-keys.',
        },
      },
      schemas: {
        ErrorResponse: {
          type: 'object',
          properties: {
            code: { type: 'string' },
            error: { type: 'string' },
            requestId: { type: 'string' },
            fields: { type: 'array', items: { type: 'object' } },
          },
        },
      },
    },
    paths: {
      '/healthz': { get: { summary: 'Health check', tags: ['System'], responses: { 200: { description: 'OK' } } } },
      '/livez': { get: { summary: 'Liveness probe', tags: ['System'], responses: { 200: { description: 'OK' } } } },
      '/readyz': { get: { summary: 'Readiness probe', tags: ['System'], responses: { 200: { description: 'Ready' } } } },
      '/metrics': { get: { summary: 'Prometheus metrics exposition', tags: ['Observability'], responses: { 200: { description: 'text/plain Prometheus metrics' } } } },
      '/v1/version': { get: { summary: 'Control plane version info', tags: ['System'], responses: { 200: { description: 'Version metadata' } } } },
      '/v1/openapi.json': { get: { summary: 'OpenAPI 3.1 contract', tags: ['System'], responses: { 200: { description: 'OpenAPI JSON document' } } } },
      '/v1/diagnostics/bundle': {
        get: {
          summary: 'Download sanitized support diagnostics bundle',
          tags: ['Observability'],
          security: bearerSecurity,
          responses: { 200: { description: 'Sanitized diagnostics JSON' }, 403: { description: 'Requires admin role' } },
        },
      },
      '/v1/auth/bootstrap-status': { get: { summary: 'First-run bootstrap & cryptographic mode status', tags: ['Auth'], responses: { 200: { description: 'Status object' } } } },
      '/v1/auth/bootstrap': { post: { summary: 'Claim initial owner account on fresh installation', tags: ['Auth'], responses: { 201: { description: 'Owner session created' } } } },
      '/v1/auth/register': { post: { summary: 'Self-service user & workspace registration', tags: ['Auth'], responses: { 201: { description: 'Registered' } } } },
      '/v1/auth/login': { post: { summary: 'Sign in with email/username and password', tags: ['Auth'], responses: { 200: { description: 'Bearer token issued' } } } },
      '/v1/auth/logout': { post: { summary: 'Revoke active session', tags: ['Auth'], security: bearerSecurity, responses: { 204: { description: 'Logged out' } } } },
      '/v1/auth/me': { get: { summary: 'Current authenticated principal', tags: ['Auth'], security: bearerSecurity, responses: { 200: { description: 'Principal profile' } } } },
      '/v1/auth/password': { post: { summary: 'Change account password', tags: ['Auth'], security: bearerSecurity, responses: { 200: { description: 'Password updated' } } } },
      '/v1/auth/sessions': { get: { summary: 'List active sessions', tags: ['Auth'], security: bearerSecurity, responses: { 200: { description: 'Sessions list' } } } },
      '/v1/auth/api-keys': {
        get: { summary: 'List API keys', tags: ['Auth'], security: bearerSecurity, responses: { 200: { description: 'Key metadata' } } },
        post: { summary: 'Create API key', tags: ['Auth'], security: bearerSecurity, responses: { 201: { description: 'API key token (shown once)' } } },
      },
      '/v1/organization/members': {
        get: { summary: 'List organization members', tags: ['Governance'], security: bearerSecurity, responses: { 200: { description: 'Members list' } } },
        post: { summary: 'Invite organization member', tags: ['Governance'], security: bearerSecurity, responses: { 201: { description: 'Member added' } } },
      },
      '/v1/projects': {
        get: { summary: 'List accessible projects', tags: ['Projects'], security: bearerSecurity, responses: { 200: { description: 'Project list' } } },
        post: { summary: 'Create project', tags: ['Projects'], security: bearerSecurity, responses: { 201: { description: 'Project created' } } },
      },
      '/v1/projects/{name}': {
        parameters: [projectParam],
        get: { summary: 'Get project manifest', tags: ['Projects'], security: bearerSecurity, responses: { 200: { description: 'Project object' } } },
        patch: { summary: 'Update project manifest (If-Match required)', tags: ['Projects'], security: bearerSecurity, responses: { 200: { description: 'Updated project' } } },
        delete: { summary: 'Delete project (confirmation + audit reason required)', tags: ['Projects'], security: bearerSecurity, responses: { 204: { description: 'Deleted' } } },
      },
      '/v1/projects/{name}/databases': {
        parameters: [projectParam],
        get: { summary: 'List project vector/SQL databases', tags: ['Databases'], security: bearerSecurity, responses: { 200: { description: 'Database list' } } },
        post: { summary: 'Provision DatabaseInstance', tags: ['Databases'], security: bearerSecurity, responses: { 201: { description: 'Database provisioned' } } },
      },
      '/v1/projects/{name}/databases/{dbName}/records': {
        parameters: [projectParam, { name: 'dbName', in: 'path', required: true, schema: { type: 'string' } }],
        get: { summary: 'List/filter vector records', tags: ['Databases'], security: bearerSecurity, responses: { 200: { description: 'Records list' } } },
        post: { summary: 'Upsert document & vector embedding', tags: ['Databases'], security: bearerSecurity, responses: { 201: { description: 'Record upserted' } } },
      },
      '/v1/projects/{name}/databases/{dbName}/search': {
        parameters: [projectParam, { name: 'dbName', in: 'path', required: true, schema: { type: 'string' } }],
        post: { summary: 'Semantic vector similarity search', tags: ['Databases'], security: bearerSecurity, responses: { 200: { description: 'Ranked matches' } } },
      },
      '/v1/projects/{name}/databases/{dbName}/health': {
        parameters: [projectParam, { name: 'dbName', in: 'path', required: true, schema: { type: 'string' } }],
        post: { summary: 'Poll live database engine health', tags: ['Databases'], security: bearerSecurity, responses: { 200: { description: 'Health check result' } } },
      },
      '/v1/projects/{name}/buckets': {
        parameters: [projectParam],
        get: { summary: 'List StorageBuckets', tags: ['Storage'], security: bearerSecurity, responses: { 200: { description: 'Buckets list' } } },
        post: { summary: 'Create StorageBucket', tags: ['Storage'], security: bearerSecurity, responses: { 201: { description: 'Bucket created' } } },
      },
      '/v1/projects/{name}/buckets/{bucketName}/objects': {
        parameters: [projectParam, { name: 'bucketName', in: 'path', required: true, schema: { type: 'string' } }],
        get: { summary: 'List objects in bucket', tags: ['Storage'], security: bearerSecurity, responses: { 200: { description: 'Objects list' } } },
        post: { summary: 'Upload object into bucket', tags: ['Storage'], security: bearerSecurity, responses: { 201: { description: 'Object stored' } } },
      },
      '/v1/projects/{name}/buckets/{bucketName}/signed-url': {
        parameters: [projectParam, { name: 'bucketName', in: 'path', required: true, schema: { type: 'string' } }],
        post: { summary: 'Issue HMAC-SHA256 signed GET/PUT object URL', tags: ['Storage'], security: bearerSecurity, responses: { 200: { description: 'Signed URL payload' } } },
      },
      '/objects/{project}/{bucket}': {
        parameters: [
          { name: 'project', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'bucket', in: 'path', required: true, schema: { type: 'string' } },
        ],
        get: { summary: 'Download object via signed GET URL', tags: ['Storage'], responses: { 200: { description: 'Object bytes' } } },
        put: { summary: 'Upload object via signed PUT URL', tags: ['Storage'], responses: { 201: { description: 'Object uploaded' } } },
      },
      '/v1/projects/{name}/functions': {
        parameters: [projectParam],
        get: { summary: 'List AgentFunctions', tags: ['Functions'], security: bearerSecurity, responses: { 200: { description: 'Functions list' } } },
        post: { summary: 'Deploy AgentFunction', tags: ['Functions'], security: bearerSecurity, responses: { 201: { description: 'Function deployed' } } },
      },
      '/v1/projects/{name}/functions/{fnName}/invoke': {
        parameters: [projectParam, { name: 'fnName', in: 'path', required: true, schema: { type: 'string' } }],
        post: { summary: 'Execute AgentFunction in isolated worker process', tags: ['Functions'], security: bearerSecurity, responses: { 200: { description: 'Invocation result with logs and traceId' } } },
      },
      '/v1/projects/{name}/models': {
        parameters: [projectParam],
        get: { summary: 'List ModelEndpoints', tags: ['Models'], security: bearerSecurity, responses: { 200: { description: 'Model list' } } },
        post: { summary: 'Register ModelEndpoint', tags: ['Models'], security: bearerSecurity, responses: { 201: { description: 'Model registered' } } },
      },
      '/v1/projects/{name}/models/{alias}/test': {
        parameters: [projectParam, { name: 'alias', in: 'path', required: true, schema: { type: 'string' } }],
        post: { summary: 'Test model gateway completion', tags: ['Models'], security: bearerSecurity, responses: { 200: { description: 'Gateway completion & token usage' } } },
      },
      '/v1/chat/completions': {
        post: {
          summary: 'OpenAI-compatible chat completion proxy with Vault keys & guardrails',
          tags: ['Models'],
          security: bearerSecurity,
          responses: { 200: { description: 'OpenAI chat.completion JSON' }, 403: { description: 'Blocked by guardrail policy' } },
        },
      },
      '/v1/projects/{name}/secrets': {
        parameters: [projectParam],
        get: { summary: 'List AES-256-GCM encrypted secret metadata (write-only)', tags: ['Secrets'], security: bearerSecurity, responses: { 200: { description: 'Secret metadata' } } },
        post: { summary: 'Create or rotate encrypted secret', tags: ['Secrets'], security: bearerSecurity, responses: { 201: { description: 'Secret encrypted & saved' } } },
      },
      '/v1/projects/{name}/knowledge': {
        parameters: [projectParam],
        get: { summary: 'List RAG pipelines and ingestion jobs', tags: ['Knowledge'], security: bearerSecurity, responses: { 200: { description: 'Pipelines and jobs' } } },
        post: { summary: 'Create KnowledgePipeline', tags: ['Knowledge'], security: bearerSecurity, responses: { 201: { description: 'Pipeline created' } } },
      },
      '/v1/projects/{name}/knowledge/{pipelineName}/ingest': {
        parameters: [projectParam, { name: 'pipelineName', in: 'path', required: true, schema: { type: 'string' } }],
        post: { summary: 'Chunk & embed bucket/inline documents into target vector database', tags: ['Knowledge'], security: bearerSecurity, responses: { 200: { description: 'Ingestion job result' } } },
      },
      '/v1/projects/{name}/knowledge/{pipelineName}/retrieve': {
        parameters: [projectParam, { name: 'pipelineName', in: 'path', required: true, schema: { type: 'string' } }],
        post: { summary: 'Semantic retrieval + optional grounded model answer', tags: ['Knowledge'], security: bearerSecurity, responses: { 200: { description: 'Hits & optional grounded answer' } } },
      },
      '/v1/projects/{name}/tools': {
        parameters: [projectParam],
        get: { summary: 'List Tools and MCPServers', tags: ['Tools & MCP'], security: bearerSecurity, responses: { 200: { description: 'Tools and MCP servers' } } },
        post: { summary: 'Register Tool or MCPServer with egress allowlist', tags: ['Tools & MCP'], security: bearerSecurity, responses: { 201: { description: 'Registered' } } },
      },
      '/v1/projects/{name}/tools/{toolName}/health': {
        parameters: [projectParam, { name: 'toolName', in: 'path', required: true, schema: { type: 'string' } }],
        post: { summary: 'Probe Tool/MCPServer health (tools/list for MCP)', tags: ['Tools & MCP'], security: bearerSecurity, responses: { 200: { description: 'Health result' } } },
      },
      '/v1/projects/{name}/tools/{toolName}/invoke': {
        parameters: [projectParam, { name: 'toolName', in: 'path', required: true, schema: { type: 'string' } }],
        post: {
          summary: 'Execute Tool or MCPServer (enforces egress allowlists & single-use approvals)',
          tags: ['Tools & MCP'],
          security: bearerSecurity,
          responses: { 200: { description: 'Execution output' }, 428: { description: 'Human approval required' } },
        },
      },
      '/v1/projects/{name}/guardrails': {
        parameters: [projectParam],
        get: { summary: 'List GuardrailRules and pending ApprovalRequests', tags: ['Guardrails'], security: bearerSecurity, responses: { 200: { description: 'Rules & approvals' } } },
        post: { summary: 'Create or update GuardrailRule', tags: ['Guardrails'], security: bearerSecurity, responses: { 201: { description: 'Rule saved' } } },
      },
      '/v1/projects/{name}/guardrails/evaluate': {
        parameters: [projectParam],
        post: { summary: 'Simulate guardrail evaluation on sample input/output/tool call', tags: ['Guardrails'], security: bearerSecurity, responses: { 200: { description: 'Evaluation verdict' } } },
      },
      '/v1/projects/{name}/approvals/{id}/decide': {
        parameters: [projectParam, { name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        post: { summary: 'Approve or reject single-use scoped ApprovalRequest (operator+)', tags: ['Guardrails'], security: bearerSecurity, responses: { 200: { description: 'Updated approval' } } },
      },
      '/v1/projects/{name}/traces': {
        parameters: [projectParam],
        get: { summary: 'List execution traces and evaluation runs', tags: ['Tracing & Evals'], security: bearerSecurity, responses: { 200: { description: 'Traces and evaluations' } } },
        post: { summary: 'Ingest trace/span', tags: ['Tracing & Evals'], security: bearerSecurity, responses: { 201: { description: 'Trace recorded' } } },
      },
      '/v1/projects/{name}/evaluations': {
        parameters: [projectParam],
        post: { summary: 'Run dataset evaluation suite against pipeline, model, or function', tags: ['Tracing & Evals'], security: bearerSecurity, responses: { 201: { description: 'EvaluationRun result' } } },
      },
      '/v1/operations': { get: { summary: 'List control-plane operations', tags: ['Observability'], security: bearerSecurity, responses: { 200: { description: 'Operations list' } } } },
      '/v1/audit': { get: { summary: 'List organization audit events', tags: ['Governance'], security: bearerSecurity, responses: { 200: { description: 'Audit events' } } } },
      '/v1/cluster/status': { get: { summary: 'Host & cluster status', tags: ['Operations'], security: bearerSecurity, responses: { 200: { description: 'Cluster status' } } } },
      '/v1/settings': {
        get: { summary: 'Organization settings', tags: ['Governance'], security: bearerSecurity, responses: { 200: { description: 'Settings object' } } },
        patch: { summary: 'Update organization settings', tags: ['Governance'], security: bearerSecurity, responses: { 200: { description: 'Updated settings' } } },
      },
    },
  };
}
