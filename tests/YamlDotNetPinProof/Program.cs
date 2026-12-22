// Exercises every YAML path KubernetesClient uses: kubeconfig loading (outside the cluster the
// backend calls BuildConfigFromConfigFile) and KubernetesYaml (de)serialisation of objects.
using k8s;
using k8s.Models;
var kubeconfig = Path.Combine(Path.GetTempPath(), $"kc-{Guid.NewGuid():N}.yaml");
File.WriteAllText(kubeconfig, """
apiVersion: v1
kind: Config
clusters:
- name: c
  cluster: { server: "https://k8s.example.com:6443", insecure-skip-tls-verify: true }
users:
- name: u
  user: { token: "abc" }
contexts:
- name: ctx
  context: { cluster: c, user: u, namespace: agenthub }
current-context: ctx
""");
var cfg = KubernetesClientConfiguration.BuildConfigFromConfigFile(kubeconfig);
Console.WriteLine($"kubeconfig: host={cfg.Host} ns={cfg.Namespace} token={(cfg.AccessToken == "abc")}");
var pod = new V1Pod { Metadata = new V1ObjectMeta { Name = "p", Labels = new Dictionary<string, string> { ["a"] = "b" } },
    Spec = new V1PodSpec { Containers = [new V1Container { Name = "c", Image = "example.com/x:1", Resources = new V1ResourceRequirements { Limits = new Dictionary<string, ResourceQuantity> { ["memory"] = new("512Mi") } } }] } };
var yaml = KubernetesYaml.Serialize(pod);
var back = KubernetesYaml.Deserialize<V1Pod>(yaml);
Console.WriteLine($"roundtrip: {back.Metadata.Name} {back.Spec.Containers[0].Image} {back.Spec.Containers[0].Resources.Limits["memory"]}");
var objs = KubernetesYaml.LoadAllFromString("apiVersion: v1\nkind: ConfigMap\nmetadata: {name: m}\ndata: {k: v}\n---\napiVersion: v1\nkind: Secret\nmetadata: {name: s}\nstringData: {x: y}\n");
Console.WriteLine($"loadAll: {string.Join(",", objs.Select(o => o.GetType().Name))}");
Console.WriteLine($"YamlDotNet loaded: {typeof(YamlDotNet.Serialization.ISerializer).Assembly.GetName().Version}");
File.Delete(kubeconfig);
