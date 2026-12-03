"""Reconnect 64 synthetic clients and record the first new application frame."""

import asyncio
import json
import sys
import time
from pathlib import Path
from websockets.asyncio.client import connect


async def client(index, samples):
    generations = 0
    while generations < 2:
        try:
            async with connect("ws://127.0.0.1:23333/ws?token=lab-browser-b13-fixture", proxy=None,
                               open_timeout=1, close_timeout=0.1,
                               origin="http://127.0.0.1:23333") as peer:
                trx = f"b13-{index}-{generations}"
                await peer.send(json.dumps({"action": "join", "trxId": trx,
                                            "data": {"channelId": "b13", "rendererMode": "onair"}}))
                acknowledged = False
                while True:
                    payload = await asyncio.wait_for(peer.recv(), 3)
                    if isinstance(payload, bytes):
                        continue
                    frame = json.loads(payload)
                    if frame.get("action") == "join_res" and frame.get("trxId") == trx:
                        acknowledged = True
                    if acknowledged and frame.get("channel") == "b13" and frame.get("mode") == "onair":
                        if generations == 0 or frame["epoch"] > samples[index][0][1]:
                            samples[index].append((time.monotonic_ns() // 1_000_000, frame["epoch"],
                                                   frame["upstreamJoinUtcUs"]))
                            generations += 1
                            break
                if generations == 1:
                    async for _ in peer:
                        pass
                else:
                    await asyncio.sleep(3)
        except Exception:
            await asyncio.sleep(0.15)


async def main():
    samples = [[] for _ in range(64)]
    async with asyncio.TaskGroup() as group:
        for index in range(64):
            group.create_task(client(index, samples))
        for generation, name in [(1, "before"), (2, "after")]:
            while not all(len(records) >= generation for records in samples):
                await asyncio.sleep(0.05)
            timestamps, upstream, joined_at = zip(*(records[generation - 1] for records in samples))
            assert len(set(upstream)) == 1, "unexpected upstream generations for a single renderer identity"
            path = Path(sys.argv[1] + "-" + name)
            receipt = {"clients": len(samples), "first_frame_monotonic_ms": min(timestamps),
                       "all_clients_monotonic_ms": max(timestamps), "upstream_first_frame_utc_us": upstream[0],
                       "upstream_join_utc_us": joined_at[0]}
            temp = path.with_suffix(".tmp")
            temp.write_text(json.dumps(receipt), encoding="utf-8")
            temp.replace(path)


asyncio.run(main())
