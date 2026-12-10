"""Assert a real fixture application acknowledgement and first frame through Nginx."""
import asyncio
import json

from websockets.asyncio.client import connect


async def main():
    for attempt in range(10):
        try:
            async with connect(
                "ws://127.0.0.1:23333/ws?token=lab-browser-rc5-upgrade-fixture",
                proxy=None,
                origin="http://127.0.0.1:23333",
                open_timeout=2,
                close_timeout=1,
            ) as peer:
                await peer.send(json.dumps({
                    "action": "join",
                    "trxId": "rc5-upgrade",
                    "data": {"channelId": "qualification-rc5-upgrade", "rendererMode": "onair"},
                }))
                acknowledged = False
                while True:
                    raw = await asyncio.wait_for(peer.recv(), 3)
                    if not isinstance(raw, str):
                        continue
                    data = json.loads(raw)
                    if data.get("action") == "join_res" and data.get("trxId") == "rc5-upgrade":
                        acknowledged = True
                    if acknowledged and data.get("channel") == "qualification-rc5-upgrade" and data.get("fixtureFrame", 0) > 0:
                        print("PASS synthetic upstream WSS acknowledgement and application frame")
                        return
        except (OSError, asyncio.TimeoutError):
            if attempt == 9:
                raise
            await asyncio.sleep(0.25)


async def qualify():
    await asyncio.wait_for(main(), timeout=15)


asyncio.run(qualify())
