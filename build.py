#!/usr/bin/env python3
"""Builds dist/index.html: report_converter.html with the PDF reader (lib/) inlined,
so it is one self-contained file (for Cloudflare Pages, a shared drive, etc.)."""
import os
root = os.path.dirname(os.path.abspath(__file__))
rd = lambda p: open(os.path.join(root, p), encoding="utf-8").read()
src = rd("report_converter.html")
tags = '    <script src="lib/pdf.min.js"></script>\n    <script src="lib/pdf.worker.min.js"></script>\n'
assert tags in src
lib, worker = rd("lib/pdf.min.js"), rd("lib/pdf.worker.min.js")
assert "</script" not in lib + worker
inline = (
    "    <script>\n" + lib + "\n</script>\n"
    # the worker's code is kept as text and started from a blob URL
    '    <script type="text/plain" id="pdfWorker">\n' + worker + "\n</script>\n"
    '    <script>pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([document.getElementById("pdfWorker").textContent], { type: "text/javascript" }));</script>\n'
)
os.makedirs(os.path.join(root, "dist"), exist_ok=True)
out = os.path.join(root, "dist", "index.html")
open(out, "w", encoding="utf-8").write(src.replace(tags, inline))
# same file under a descriptive name, used by the Power App's download button
open(os.path.join(root, "dist", "ward_list_converter.html"), "w", encoding="utf-8").write(src.replace(tags, inline))
print(f"wrote {out} ({os.path.getsize(out) / 1e6:.2f} MB)")
