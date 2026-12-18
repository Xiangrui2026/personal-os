"""Check the shipping Linux renderer at the exact PDF limit, without private files."""

import struct
import subprocess
import sys
import tempfile
import time
from pathlib import Path

LIMIT = 100 * 1024 * 1024
PAGES = 50


def document(out):
    """Draw a different monochrome ruled sheet on every page, about 2 MB each."""
    offsets = []

    def obj(body):
        offsets.append(out.tell())
        out.write(f"{len(offsets)} 0 obj\n".encode())
        out.write(body)
        out.write(b"\nendobj\n")

    def stream(attrs, data):
        return (
            b"<< "
            + attrs
            + b" /Length %d >>\nstream\n" % len(data)
            + data
            + b"\nendstream"
        )

    out.write(b"%PDF-1.4\n")
    obj(b"<< /Type /Catalog /Pages 2 0 R >>")
    kids = " ".join(f"{4 + 2 * i} 0 R" for i in range(PAGES))
    obj(f"<< /Type /Pages /Count {PAGES} /Kids [{kids}] >>".encode())
    obj(stream(b"", b"q 600 0 0 864 0 0 cm /Paper Do Q"))
    for i in range(PAGES):
        obj(
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 864] "
            b"/Resources << /XObject << /Paper %d 0 R >> >> /Contents 3 0 R >>"
            % (5 + 2 * i)
        )
        row = b"\xff" * 80 + b"\x9a" * 2 + b"\xff" * 1118
        pixels = (row * 46 + bytes([160 + i]) * 2400) * 36
        obj(
            stream(
                b"/Type /XObject /Subtype /Image /Width 1200 /Height 1728 "
                b"/ColorSpace /DeviceGray /BitsPerComponent 8",
                pixels,
            )
        )
    count = len(offsets) + 1
    xref = f"xref\n0 {count}\n0000000000 65535 f \n"
    xref += "".join(f"{offset:010d} 00000 n \n" for offset in offsets)
    xref += f"trailer\n<< /Size {count} /Root 1 0 R >>\nstartxref\n"
    start = LIMIT - len(xref) - len("000000000\n%%EOF\n")
    assert out.tell() < start
    out.write(b" " * (start - out.tell()))
    out.write(xref.encode() + f"{start}\n%%EOF\n".encode())
    assert out.tell() == LIMIT
    out.seek(0)


def check(binary):
    started = time.monotonic()
    with tempfile.TemporaryFile() as source:
        document(source)
        result = subprocess.run(
            [str(Path(binary).resolve()), "--render-draft", str(LIMIT)],
            stdin=source,
            stdout=subprocess.PIPE,
            check=True,
            timeout=320,
        )
    output = result.stdout
    start = 0
    for _ in range(PAGES):
        (length,) = struct.unpack_from(">I", output, start)
        start += 4
        assert 0 < length <= 2 * 1024 * 1024
        assert output[start : start + 2] == b"\xff\xd8"
        start += length
        assert output[start - 2 : start] == b"\xff\xd9"
    assert output[start:] == bytes(4)
    print(f"100 MiB scanned PDF, {PAGES} previews in {time.monotonic() - started:.1f}s")
    if sys.platform == "linux":
        import resource

        rss = resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss
        print(f"Renderer peak resident memory {rss / 1024:.1f} MiB")


if __name__ == "__main__":
    check(sys.argv[1])
