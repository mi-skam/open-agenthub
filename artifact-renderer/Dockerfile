FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY artifact-renderer/ArtifactRenderer.csproj artifact-renderer/
RUN dotnet restore artifact-renderer/ArtifactRenderer.csproj
COPY artifact-renderer/ artifact-renderer/
RUN dotnet publish artifact-renderer/ArtifactRenderer.csproj -c Release -o /app --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:10.0
USER root
# OS_PACKAGES_REFRESH (a UTC date, passed by CI) is what makes this layer rebuild daily. Its RUN
# line never changes, so the CI layer cache otherwise served the packages of the first build
# indefinitely and images shipped CVEs the distribution had long fixed. See
# docs/image-os-packages.md.
ARG OS_PACKAGES_REFRESH
RUN apt-get update \
    && apt-get upgrade -y \
    && apt-get install -y --no-install-recommends libreoffice-core libreoffice-writer libreoffice-calc libreoffice-impress fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /tmp/render \
    && chown 1000:1000 /tmp/render
WORKDIR /app
COPY --from=build /app .
USER 1000:1000
ENV ASPNETCORE_URLS=http://+:8080 \
    Renderer__WorkRoot=/tmp/render
EXPOSE 8080
ENTRYPOINT ["dotnet", "ArtifactRenderer.dll"]
