using System.Net;
using System.Text;

namespace AgentHub.Api.Tests;

// The consumer owns each response and stream. Disposing in the fake would close the
// body before the caller can read it, and sharing one breaks the next request.
internal static class FixtureResponse
{
    public static HttpResponseMessage Http(HttpStatusCode status, HttpContent? content = null) =>
        new(status) { Content = content };

    public static HttpResponseMessage Json(string body, HttpStatusCode status = HttpStatusCode.OK) =>
        new(status) { Content = new StringContent(body, Encoding.UTF8, "application/json") };

    public static HttpResponseMessage Redirect(Uri location) =>
        new(HttpStatusCode.Redirect) { Headers = { Location = location } };

    public static Stream Open(byte[] bytes, bool writable = true) => new MemoryStream(bytes, writable);

    public static Stream OpenRange(byte[] bytes, long from, long length) =>
        new MemoryStream(bytes, (int)from, (int)Math.Min(length, bytes.Length - from), writable: false);
}
