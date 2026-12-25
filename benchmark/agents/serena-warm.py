"""warm.py <url> <name path> <file>: wait for Serena, ask one real question, print how long it took and how much came back."""
import asyncio, json, re, sys, time
import httpx2
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client

async def main(url, name, file):
    t0 = time.monotonic()
    while True:
        try:
            async with httpx2.AsyncClient(timeout=1200) as client, streamable_http_client(url, http_client=client) as (r, w, *_):
                async with ClientSession(r, w) as s:
                    await s.initialize()
                    text = lambda res: "\n".join(getattr(c, "text", "") for c in res.content)
                    manual = text(await s.call_tool("initial_instructions", {}))
                    sid = re.search(r"session[^`\"'\n]*[`\"']([^`\"'\n]+)[`\"']", manual, re.I)
                    code = f's.lsp.find_referencing_symbols("{name}", "{file}")'
                    ans = text(await s.call_tool("serena_repl", {"session": sid.group(1) if sid else "", "code": code}))
                    print(json.dumps({"ms": round((time.monotonic() - t0) * 1000), "found": ans.count("content_around_reference"), "bytes": len(ans), "head": "" if "content_around" in ans else ans[:300]}))
                    return
        except Exception as e:
            if time.monotonic() - t0 > 300 or "Connect" not in repr(e) + repr(getattr(e, "exceptions", "")): raise
            await asyncio.sleep(0.5)

asyncio.run(main(*sys.argv[1:]))
