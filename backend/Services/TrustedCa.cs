using k8s.Models;

namespace AgentHub.Api.Services;

/// <summary>
/// An organisation's own certificate authorities, trusted by every session-side container
/// (docs/agent-trusted-ca.md). The source is <c>agent.trustedCaConfigMap</c>: a ConfigMap in the
/// sessions namespace with a PEM bundle under <c>ca.crt</c>.
/// </summary>
public static class TrustedCa
{
    public const string VolumeName = "trusted-ca";
    public const string BundleVolumeName = "trusted-ca-bundle";
    /// <summary>The ConfigMap as mounted; kept since 1.20 because NODE_EXTRA_CA_CERTS pointed here.</summary>
    public const string SourceDirectory = "/etc/agenthub/ca";
    public const string SourceFile = SourceDirectory + "/ca.crt";
    /// <summary>Written by the init container: the organisation's CAs alone, and the public
    /// roots with them appended.</summary>
    public const string BundleDirectory = "/etc/agenthub/ca-bundle";
    public const string BundleCaFile = BundleDirectory + "/ca.crt";
    public const string BundleFile = BundleDirectory + "/ca-certificates.crt";
    /// <summary>Where a helper's init container takes the PEM from: helpers live in a
    /// namespace of their own, which the ConfigMap cannot be mounted from.</summary>
    public const string PemEnv = "AGENTHUB_TRUSTED_CA_PEM";

    /// <summary>
    /// The init container's script. A non-root container cannot run update-ca-certificates, so
    /// the merged bundle goes into an emptyDir and the environment points at it instead.
    /// The public roots are copied from the image the script runs in: replacing them with the
    /// organisation's bundle alone would make every public host fail, and a bundle without any
    /// public roots would do the same silently. So no system bundle, or no certificate in the
    /// organisation's file, ends the pod start with a message rather than with a pod whose TLS
    /// fails later for a reason nobody can see.
    /// </summary>
    public const string BuildScript = """
        set -eu
        out=/etc/agenthub/ca-bundle
        if [ -n "${AGENTHUB_TRUSTED_CA_PEM:-}" ]; then
          printf '%s\n' "$AGENTHUB_TRUSTED_CA_PEM" > "$out/ca.crt"
        else
          cat /etc/agenthub/ca/ca.crt > "$out/ca.crt"
        fi
        fail() { printf 'trusted CA: %s\n' "$1" | tee "${TERMINATION_MESSAGE_PATH:-/dev/termination-log}" >&2; exit 1; }
        grep -q -- '-----BEGIN CERTIFICATE-----' "$out/ca.crt" \
          || fail "ca.crt of agent.trustedCaConfigMap holds no PEM certificate"
        system=""
        for candidate in /etc/ssl/certs/ca-certificates.crt /etc/pki/tls/certs/ca-bundle.crt /etc/ssl/ca-bundle.pem /etc/ssl/cert.pem; do
          if [ -s "$candidate" ]; then system=$candidate; break; fi
        done
        [ -n "$system" ] || fail "the image has no system CA bundle to keep the public roots from"
        { cat "$system"; echo; cat "$out/ca.crt"; } > "$out/ca-certificates.crt"
        chmod 0444 "$out/ca.crt" "$out/ca-certificates.crt"
        echo "trusted CA: $(grep -c -- '-----BEGIN CERTIFICATE-----' "$out/ca.crt") added to the roots of $system"
        """;

    public const string ChromiumPolicyDirectory = "/etc/chromium/policies/managed";

    /// <summary>
    /// Chromium on Linux verifies against its own root store and the NSS database, and reads
    /// none of the files or variables above. Its CACertificates policy takes the DER of each
    /// certificate in base64, which is exactly the body of a PEM block, so the script needs no
    /// openssl. A managed policy rather than an import into the profile's NSS database: the
    /// image has no certutil, and the page's user cannot remove a managed policy from the
    /// browser's settings.
    /// </summary>
    public const string ChromiumPolicyScript = """
        set -eu
        source=${SOURCE:-/etc/agenthub/ca/ca.crt}
        out=${OUT:-/etc/chromium/policies/managed}
        awk '
          BEGIN { printf "{\"CACertificates\":["; n = 0 }
          /-----BEGIN CERTIFICATE-----/ { inside = 1; body = ""; next }
          /-----END CERTIFICATE-----/ { if (inside) printf "%s\"%s\"", (n++ ? "," : ""), body; inside = 0; next }
          inside { gsub(/[^A-Za-z0-9+\/=]/, ""); body = body $0 }
          END { print "]}"; if (n == 0) exit 3 }
        ' "$source" > "$out/agenthub-trusted-ca.json" || {
          echo "trusted CA: ca.crt of agent.trustedCaConfigMap holds no PEM certificate" | tee /dev/termination-log >&2; exit 1; }
        chmod 0444 "$out/agenthub-trusted-ca.json"
        echo "trusted CA: Chromium policy written"
        """;

    /// <summary>
    /// The variables that make the common TLS stacks use the merged bundle. Each replaces its
    /// tool's own default, which is why it must hold the public roots as well. Node is the
    /// exception: NODE_EXTRA_CA_CERTS adds to its compiled-in roots, so it gets the
    /// organisation's file alone, as it did before.
    /// </summary>
    public static IEnumerable<V1EnvVar> Environment(string nodeExtraCaFile) =>
    [
        // OpenSSL (curl, Python's ssl, Ruby, PHP), Go and uv/rustls-native read this one.
        new() { Name = "SSL_CERT_FILE", Value = BundleFile },
        // Python requests and pip use certifi unless told otherwise.
        new() { Name = "REQUESTS_CA_BUNDLE", Value = BundleFile },
        new() { Name = "CURL_CA_BUNDLE", Value = BundleFile },
        new() { Name = "GIT_SSL_CAINFO", Value = BundleFile },
        new() { Name = "NODE_EXTRA_CA_CERTS", Value = nodeExtraCaFile }
    ];

    public static V1Volume SourceVolume(string configMap) => new()
    {
        Name = VolumeName,
        ConfigMap = new V1ConfigMapVolumeSource
        {
            Name = configMap,
            Items = [new V1KeyToPath { Key = "ca.crt", Path = "ca.crt" }]
        }
    };

    public static V1Volume BundleVolume() => new()
    {
        Name = BundleVolumeName,
        EmptyDir = new V1EmptyDirVolumeSource { SizeLimit = new ResourceQuantity("8Mi") }
    };

    public static V1VolumeMount SourceMount() =>
        new() { Name = VolumeName, MountPath = SourceDirectory, ReadOnlyProperty = true };

    public static V1VolumeMount BundleMount(bool readOnly = true) =>
        new() { Name = BundleVolumeName, MountPath = BundleDirectory, ReadOnlyProperty = readOnly };

    /// <summary>
    /// Runs in the git-clone image rather than the session's own: that image is pulled for every
    /// session with a repository already, it always has a shell and the distribution bundle, and
    /// a custom session image or an arbitrary helper image may have neither.
    /// </summary>
    public static V1Container BuildContainer(
        string image, string? pullPolicy, V1SecurityContext security, string? pem = null) => new()
    {
        Name = "trusted-ca",
        Image = image,
        ImagePullPolicy = pullPolicy,
        Command = ["/bin/sh", "-c", BuildScript.Replace("\r\n", "\n")],
        Env = pem is null ? null : [new V1EnvVar { Name = PemEnv, Value = pem }],
        VolumeMounts = pem is null
            ? [SourceMount(), BundleMount(readOnly: false)]
            : [BundleMount(readOnly: false)],
        SecurityContext = security,
        // Requests equal limits, as for every helper: a helper namespace's quota is a hard sum.
        Resources = new V1ResourceRequirements
        {
            Requests = new Dictionary<string, ResourceQuantity> { ["cpu"] = new("100m"), ["memory"] = new("64Mi") },
            Limits = new Dictionary<string, ResourceQuantity> { ["cpu"] = new("100m"), ["memory"] = new("64Mi") }
        }
    };
}
