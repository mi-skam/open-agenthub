using AgentHub.Api.Chat;
using AgentHub.Api.Chat.Telegram;
using AgentHub.Api.Ee.Slack;
using Microsoft.Extensions.Logging.Abstractions;
using System.Net.Http.Json;
using Xunit;

namespace AgentHub.Api.Tests;

public class ChatFileTests
{
    [Fact]
    public void PhotoUsesLargestVersionEvenWithoutCaption()
    {
        var update = TelegramUpdate.Parse("""
            {"message":{"chat":{"id":5,"type":"private"},"from":{"id":5},
              "photo":[{"file_id":"small"},{"file_id":"large","file_size":1024}]}}
            """);
        Assert.Equal(new TelegramFile("large", "photo.jpg", 1024), update!.File);
        Assert.Equal("", update.Text);
        Assert.Equal("5", update.PrivateSender);
    }

    [Fact]
    public void DocumentPreservesCaptionAndReplyTarget()
    {
        var update = TelegramUpdate.Parse("""
            {"message":{"chat":{"id":5},"reply_to_message":{"message_id":12},"caption":"/status",
              "document":{"file_id":"doc","file_name":"report.pdf"}}}
            """);
        Assert.Equal(new TelegramFile("doc", "report.pdf", null), update!.File);
        Assert.Equal("/status", update.Text);
        Assert.Equal("12", update.ReplyToMessageId);
    }

    [Theory]
    [InlineData("https://example.com/file")]
    [InlineData("docs/../file")]
    [InlineData("docs/%2e%2e/file")]
    [InlineData("docs/file?query")]
    public async Task TelegramRejectsNonFilePaths(string path)
    {
        using var api = new Metadata(new { result = new { file_path = path, file_size = 100 } });
        var client = new TelegramClient(api, new TelegramOptions(), NullLogger<TelegramClient>.Instance);
        await Assert.ThrowsAsync<InvalidDataException>(() =>
            client.ResolveFileAsync(new TelegramFile("id", "report.pdf", 100), default));
    }

    [Theory]
    [InlineData("https://example.com/file")]
    [InlineData("http://files.slack.com/file")]
    [InlineData("https://files.slack.com:8080/file")]
    [InlineData("https://files.slack.com.example.com/file")]
    [InlineData("https://files.slack.com@example.com/file")]
    public async Task SlackRejectsUntrustedDestinations(string url)
    {
        using var api = new Metadata(new { file = new { id = "F1", url_private_download = url } });
        var client = new SlackClient(api, new SlackOptions { BotToken = "proof" }, NullLogger<SlackClient>.Instance);
        await Assert.ThrowsAsync<InvalidDataException>(() => client.ResolveFileAsync("F1", default));
    }

    private sealed class Metadata(object body) : HttpMessageHandler, IHttpClientFactory
    {
        public HttpClient CreateClient(string name)
        {
            Assert.Equal(ChatFiles.ClientName, name);
            return new HttpClient(this, disposeHandler: false);
        }

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct) =>
            Task.FromResult(FixtureResponse.Http(System.Net.HttpStatusCode.OK, JsonContent.Create(body)));
    }
}
