# YamlDotNet pin proof (#727)

The backend pins `YamlDotNet` 18.1.2 over the 16.3.0 that `KubernetesClient` 17.0.14 was built
against. This console project runs the client's YAML paths — `BuildConfigFromConfigFile` on a
kubeconfig, `KubernetesYaml.Serialize`/`Deserialize` of a pod, `LoadAllFromString` over two
documents — so a binary incompatibility shows up as a `MissingMethodException` here rather
than in a backend started outside a cluster.

```bash
dotnet run                               # YamlDotNet as KubernetesClient brings it (16.3.0)
dotnet run -p:YamlVersion=18.1.2         # the pinned version
```

Both print the same kubeconfig host/namespace/token, round-trip values and object types; the
last line names the YamlDotNet assembly version that was loaded.
