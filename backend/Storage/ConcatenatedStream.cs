namespace AgentHub.Api.Storage;

/// <summary>Reads a stream to its end, then a block of bytes; disposes the stream with itself.</summary>
public sealed class ConcatenatedStream(Stream head, ReadOnlyMemory<byte> tail) : Stream
{
    private bool _headDone;
    private int _tailRead;

    public override bool CanRead => true;
    public override bool CanSeek => false;
    public override bool CanWrite => false;
    public override long Length => throw new NotSupportedException();
    public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }

    public override int Read(byte[] buffer, int offset, int count)
        => ReadAsync(buffer.AsMemory(offset, count)).AsTask().GetAwaiter().GetResult();

    public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken ct = default)
    {
        if (buffer.Length == 0) return 0;
        if (!_headDone)
        {
            var read = await head.ReadAsync(buffer, ct);
            if (read > 0) return read;
            _headDone = true;
        }
        var count = Math.Min(buffer.Length, tail.Length - _tailRead);
        tail.Slice(_tailRead, count).CopyTo(buffer);
        _tailRead += count;
        return count;
    }

    public override Task<int> ReadAsync(byte[] buffer, int offset, int count, CancellationToken ct)
        => ReadAsync(buffer.AsMemory(offset, count), ct).AsTask();

    public override void Flush() { }
    public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
    public override void SetLength(long value) => throw new NotSupportedException();
    public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();

    protected override void Dispose(bool disposing)
    {
        if (disposing) head.Dispose();
        base.Dispose(disposing);
    }

    public override async ValueTask DisposeAsync()
    {
        await head.DisposeAsync();
        await base.DisposeAsync();
    }
}
