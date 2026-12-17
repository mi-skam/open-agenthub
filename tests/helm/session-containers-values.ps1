param()

# Chart assertions for session containers (docs/session-containers.md): the switch, the
# cluster-wide RBAC it adds, and the admission policies that confine that RBAC. The policies'
# behaviour against a real API server is recorded in the PR that added them; these assertions
# keep the rendered values from drifting.

$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$chartPath = Join-Path $repoRoot 'helm/open-agenthub'

if (-not (Get-Command helm -ErrorAction SilentlyContinue)) { throw 'helm is required.' }

function Render([string[]]$Arguments = @()) {
    $output = & helm template agenthub-test $chartPath --namespace agenthub-test --set-string postgres.password=test-only @Arguments
    if ($LASTEXITCODE -ne 0) { throw "helm template failed with exit code $LASTEXITCODE" }
    return $output -join "`n"
}
function Assert-Contains([string]$Text, [string]$Expected) {
    if (-not $Text.Contains($Expected)) { throw "Rendered chart is missing: $Expected" }
}
function Assert-NotContains([string]$Text, [string]$Expected) {
    if ($Text.Contains($Expected)) { throw "Rendered chart unexpectedly contains: $Expected" }
}
function Document([string]$Text, [string]$Kind, [string]$Name) {
    $doc = ($Text -split "(?m)^---\s*$") | Where-Object { $_ -match "(?m)^kind: $Kind\s*$" -and $_ -match "(?m)^  name: $([regex]::Escape($Name))\s*$" }
    if (-not $doc) { throw "Rendered chart has no $Kind $Name" }
    return ($doc | Select-Object -First 1)
}

# On by default (owner decision on #107); operators switch it off.
$default = Render
foreach ($expected in @(
    'SessionContainers__Enabled: "true"',
    'SessionContainers__HubId: "agenthub-test"',
    'SessionContainers__NamespacePrefix: "agenthub-sessions-"',
    'SessionContainers__ClusterRoleName: "agenthub-test-session-containers"',
    'SessionContainers__AllowedRegistries: ""',
    'SessionContainers__RequireDigest: "false"',
    'SessionContainers__MaxPods: "5"',
    'SessionContainers__QuotaCpu: "2"',
    'SessionContainers__QuotaMemory: "4Gi"',
    'SessionContainers__QuotaEphemeralStorage: "10Gi"',
    'SessionContainers__MaxCpu: "1"',
    'SessionContainers__MaxMemory: "2Gi"',
    'SessionContainers__MaxVolumeSize: "2Gi"',
    'SessionContainers__EgressPorts: "443,22,80"'
)) { Assert-Contains $default $expected }

# The cluster-wide part: namespaces, RoleBindings, and bind on exactly one ClusterRole.
$clusterRole = Document $default 'ClusterRole' 'agenthub-test-session-containers-namespaces'
Assert-Contains $clusterRole 'resources: ["namespaces"]'
Assert-Contains $clusterRole 'verbs: ["get", "list", "watch", "create", "delete"]'
Assert-NotContains $clusterRole '"update"'
Assert-NotContains $clusterRole '"patch"'
Assert-Contains $clusterRole 'resources: ["rolebindings"]'
Assert-Contains $clusterRole 'verbs: ["bind"]'
Assert-Contains $clusterRole 'resourceNames: ["agenthub-test-session-containers"]'
Assert-NotContains $clusterRole 'resources: ["pods'
Assert-NotContains $clusterRole '"secrets"'
$clusterBinding = Document $default 'ClusterRoleBinding' 'agenthub-test-session-containers-namespaces'
Assert-Contains $clusterBinding 'name: agenthub-backend'
Assert-Contains $clusterBinding 'namespace: agenthub-test'

# The per-namespace role: what a helper needs, and none of secrets, exec or RBAC.
$nsRole = Document $default 'ClusterRole' 'agenthub-test-session-containers'
foreach ($expected in @('resources: ["pods"]', 'resources: ["pods/log"]', 'resources: ["services", "resourcequotas", "limitranges"]', 'resources: ["networkpolicies"]')) {
    Assert-Contains $nsRole $expected
}
foreach ($absent in @('"secrets"', '"configmaps"', '"pods/exec"', '"serviceaccounts"', '"roles"', '"persistentvolumeclaims"')) {
    Assert-NotContains $nsRole $absent
}
# It must never be bound cluster-wide: only the backend's own RoleBinding in a session namespace.
if ($default -match '(?ms)kind: ClusterRoleBinding.*?roleRef:\s*\n\s*apiGroup: [^\n]*\n\s*kind: ClusterRole\s*\n\s*name: agenthub-test-session-containers\s*\n') {
    throw 'The per-namespace ClusterRole is bound cluster-wide.'
}

# The admission policies that confine the RBAC above.
$nsPolicy = Document $default 'ValidatingAdmissionPolicy' 'agenthub-test-session-containers-namespaces'
foreach ($expected in @(
    'failurePolicy: Fail',
    'request.userInfo.username == "system:serviceaccount:agenthub-test:agenthub-backend"',
    'variables.ns.metadata.name.startsWith("agenthub-sessions-")',
    'variables.labels["agenthub.dev/session-containers"] == "agenthub-test"',
    'variables.labels["pod-security.kubernetes.io/enforce"] in ["restricted","baseline"]'
)) { Assert-Contains $nsPolicy $expected }
$scopePolicy = Document $default 'ValidatingAdmissionPolicy' 'agenthub-test-session-containers-scope'
foreach ($expected in @(
    'failurePolicy: Fail',
    'values: ["agenthub-test", "agenthub-sessions"]',
    'resources: ["*/*"]',
    'namespaceObject.metadata.labels["agenthub.dev/session-containers"] == "agenthub-test"',
    'object.roleRef.name == "agenthub-test-session-containers"',
    's.namespace == "agenthub-test"'
)) { Assert-Contains $scopePolicy $expected }
foreach ($name in @('agenthub-test-session-containers-namespaces', 'agenthub-test-session-containers-scope')) {
    $binding = Document $default 'ValidatingAdmissionPolicyBinding' $name
    Assert-Contains $binding "policyName: $name"
    Assert-Contains $binding 'validationActions: [Deny]'
}

# With root sessions disabled a helper namespace can only be restricted.
$noRoot = Render @('--set', 'agent.allowRootSessions=false')
Assert-Contains (Document $noRoot 'ValidatingAdmissionPolicy' 'agenthub-test-session-containers-namespaces') 'in ["restricted"]'

# Helpers get the session pod's egress list, including the ports allow-agent-egress adds.
$egress = Render @('--set', 'agent.extraEgressPorts[0]=8443', '--set', 'objectStorage.enabled=true',
    '--set-string', 'objectStorage.accessKey=GK0123456789abcdef01234567', '--set-string', 'objectStorage.secretKey=secret-only',
    '--set-string', 'objectStorage.rpcSecret=rpc-only', '--set-string', 'objectStorage.adminToken=admin-only')
Assert-Contains $egress 'SessionContainers__EgressPorts: "443,22,80,8443,3900"'
$agentEgress = Document $egress 'NetworkPolicy' 'allow-agent-egress'
foreach ($port in @(443, 22, 80, 8443)) { Assert-Contains $agentEgress "port: $port }" }
Assert-Contains (Document $egress 'NetworkPolicy' 'allow-agent-to-object-storage') 'port: 3900 }'

$custom = Render @(
    '--set', 'sessionContainers.allowedRegistries[0]=docker.io',
    '--set', 'sessionContainers.allowedRegistries[1]=registry.example.com',
    '--set', 'sessionContainers.requireDigest=true',
    '--set-string', 'sessionContainers.namespacePrefix=helpers-',
    '--set', 'sessionContainers.quota.pods=2'
)
Assert-Contains $custom 'SessionContainers__AllowedRegistries: "docker.io,registry.example.com"'
Assert-Contains $custom 'SessionContainers__RequireDigest: "true"'
Assert-Contains $custom 'SessionContainers__NamespacePrefix: "helpers-"'
Assert-Contains $custom 'variables.ns.metadata.name.startsWith("helpers-")'
Assert-Contains $custom 'SessionContainers__MaxPods: "2"'

# Off: no cluster-wide RBAC and no admission policy at all.
$disabled = Render @('--set', 'sessionContainers.enabled=false')
Assert-Contains $disabled 'SessionContainers__Enabled: "false"'
foreach ($absent in @('kind: ClusterRole', 'kind: ClusterRoleBinding', 'kind: ValidatingAdmissionPolicy', 'agenthub.dev/session-containers')) {
    Assert-NotContains $disabled $absent
}


# agent.trustedCaConfigMap (docs/agent-trusted-ca.md): the browser gets the same map, and the
# backend may read exactly that one ConfigMap — only while helpers exist that need it.
$trusted = Render @('--set', 'agent.trustedCaConfigMap=company-ca')
Assert-Contains $trusted 'Browser__TrustedCaConfigMap: "company-ca"'
Assert-Contains $trusted 'AgentHub__TrustedCaConfigMap: "company-ca"'
$manager = Document $trusted 'Role' 'agenthub-session-manager'
if ($manager -notmatch '(?s)resources: \["configmaps"\]\s+resourceNames: \["company-ca"\]\s+verbs: \["get"\]') {
    throw 'The session manager role must grant get on the trusted CA ConfigMap by name only.'
}
foreach ($rendered in @($default, (Render @('--set', 'agent.trustedCaConfigMap=company-ca', '--set', 'sessionContainers.enabled=false')))) {
    if ((Document $rendered 'Role' 'agenthub-session-manager') -match 'configmaps') {
        throw 'No ConfigMap access without a trusted CA and helper containers.'
    }
}

# A shared inline bundle must cover both namespaces, even with custom namespace names.
$pemFile = [IO.Path]::GetTempFileName()
try {
    $cert = "-----BEGIN CERTIFICATE-----`r`nQUJD`r`n-----END CERTIFICATE-----"
    [IO.File]::WriteAllText($pemFile, "$cert`r`n`r`n$cert")
    $inlineArgs = @('--set-file', "trustedCa.pem=$pemFile")
    $inline = Render ($inlineArgs + @('--set', 'sessionsNamespace=workloads'))
    $name = 'agenthub-test-trusted-ca'
    foreach ($namespace in @('workloads', 'agenthub-test')) {
        Assert-Contains $inline "name: $name`n  namespace: $namespace`n"
    }
    if ([regex]::Matches($inline, '    QUJD').Count -ne 4) { throw 'Both maps need both certificates.' }
    foreach ($consumer in @('AgentHub', 'Browser')) {
        Assert-Contains $inline "${consumer}__TrustedCaConfigMap: `"$name`""
    }
    Assert-Contains (Document $inline 'Role' 'agenthub-session-manager') "resourceNames: [`"$name`"]"
    $deployment = Document $inline 'Deployment' 'agenthub-backend'
    Assert-Contains $deployment "name: `"$name`""
    Assert-Contains $deployment 'name: SSL_CERT_FILE'
    Assert-Contains $deployment 'checksum/trusted-ca:'
    $same = Render ($inlineArgs + @('--set', 'sessionsNamespace=agenthub-test,createSessionsNamespace=false,sessionContainers.enabled=false'))
    if ([regex]::Matches($same, "(?m)^  name: $name$").Count -ne 1) { throw 'Duplicate or missing map.' }
    Assert-NotContains (Document $same 'Role' 'agenthub-session-manager') 'configmaps'
    Assert-NotContains $default 'checksum/trusted-ca:'
    foreach ($case in @('agent', 'backend', 'key', 'incomplete', 'bad-body')) {
        $extra = @()
        switch ($case) {
            'agent'   { $extra = @('--set', 'agent.trustedCaConfigMap=existing') }
            'backend' { $extra = @('--set', 'backend.trustedCaConfigMap=existing') }
            'key' { [IO.File]::WriteAllText($pemFile, "$cert`n-----BEGIN PRIVATE KEY-----") }
            'incomplete' { [IO.File]::WriteAllText($pemFile, "$cert`n-----BEGIN CERTIFICATE-----") }
            'bad-body' { [IO.File]::WriteAllText($pemFile, $cert.Replace('QUJD', '???')) }
        }
        $failure = & helm template test $chartPath --set postgres.password=test-only @inlineArgs @extra 2>&1
        if ($LASTEXITCODE -eq 0 -or "$failure" -notmatch 'trustedCa\.pem') { throw "Expected trustedCa.pem error for $case" }
    }

    $unset = Render @('--set', 'trustedCa=null,agent.trustedCaConfigMap=null,backend.trustedCaConfigMap=null')
    Assert-NotContains (Document $unset 'Deployment' 'agenthub-backend') 'SSL_CERT_FILE'
    Assert-NotContains (Document $unset 'Role' 'agenthub-session-manager') 'configmaps'

    # The CI shell propagates the final native exit code, including expected Helm failures.
    $external = Render @('--set', 'agent.trustedCaConfigMap=agents,backend.trustedCaConfigMap=hub')
    Assert-Contains $external 'Browser__TrustedCaConfigMap: "agents"'
    Assert-Contains (Document $external 'Deployment' 'agenthub-backend') 'name: "hub"'
    Assert-NotContains $external $name
} finally {
    Remove-Item $pemFile
}

Write-Output 'Session container Helm values, RBAC and admission policy assertions passed.'
