using AgentHub.Api.Controllers;
using Microsoft.Extensions.Configuration;
using Xunit;

namespace AgentHub.Api.Tests;

public class DictationTests
{
    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("/audio/transcriptions")]
    [InlineData("file:///audio")]
    [InlineData("https://user@example.com/audio")]
    public void MissingOrInvalidEndpointDisablesCapture(string? endpoint)
    {
        using var config = new ConfigurationManager { ["Dictation:Endpoint"] = endpoint, ["Dictation:Model"] = "local" };
        Assert.Null(Dictation.From(config));
    }

    [Theory]
    [InlineData("", "false", "off")]
    [InlineData("", "true", "browser")]
    [InlineData("invalid", "true", "off")]
    [InlineData("https://example.com/audio/transcriptions", "true", "hub")]
    public void BrowserRequiresExplicitOptInAndNoEndpoint(string endpoint, string enabled, string expected)
    {
        using var config = new ConfigurationManager
        {
            ["Dictation:Endpoint"] = endpoint, ["Dictation:Model"] = "local",
            ["Dictation:BrowserSpeechRecognition"] = enabled
        };
        Assert.Equal(expected, Dictation.Mode(config));
    }

    [Fact]
    public void RequiresAnExplicitModelAndAllowsPrivateServiceWithoutKey()
    {
        using var config = new ConfigurationManager { ["Dictation:Endpoint"] = "https://example.com/audio/transcriptions" };
        Assert.Null(Dictation.From(config));
        config["Dictation:Model"] = "local";
        var target = Assert.IsType<Dictation>(Dictation.From(config));
        Assert.Equal("local", target.Model);
        Assert.Null(target.Key);
    }
}
