"""One user-initiated USB smoke test against the local FrameCue Safari tab."""
import asyncio
import json
import socket
import sys
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit

REPORT = Path(__file__).resolve().parents[1] / "usb-safari-result.json"


class CheckError(Exception):
    pass


def report(stage, **details):
    result = {"time": datetime.now(timezone.utc).isoformat(), "stage": stage, **details}
    current = REPORT.with_suffix(".tmp")
    current.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    current.replace(REPORT)


def is_framecue(entry, hosts):
    page = entry.page
    url = urlsplit(page.web_url or "")
    return (entry.application.bundle == "com.apple.mobilesafari"
            and url.scheme in {"http","https"} and url.hostname in hosts
            and url.path in {"/","/index.html","/device-check"}
            and "FrameCue" in (page.web_title or ""))


async def ui_ready(session, expression, name):
    for _ in range(40):
        if await session.runtime_evaluate(expression, return_by_value=True):
            return
        await asyncio.sleep(.2)
    raise CheckError("页面未通过检查：" + name)


async def check_ui(session):
    async def click(selector):
        key = json.dumps(selector)
        await ui_ready(session,
                       f"(() => {{const el=document.querySelector({key});"
                       "if(!el||!el.getClientRects().length||el.disabled)return false;"
                       "el.click();return true;})()", selector)

    async def shows(selector):
        await ui_ready(session, "!!document.querySelector(" + json.dumps(selector) +
                       ")?.getClientRects().length", selector)

    # Only exercise visible controls on the local FrameCue app. No library writes.
    await shows('.home-inputs')
    await ui_ready(session, """[...document.querySelectorAll('#tabs a')].length===4 &&
      [...document.querySelectorAll('#app button')].filter(e=>e.getClientRects().length).length===2 &&
      document.documentElement.scrollWidth<=innerWidth+1 &&
      document.querySelector('.home-inputs [data-c=pick]').getBoundingClientRect().bottom<=
        document.querySelector('#tabs').getBoundingClientRect().top""", "首页双入口与屏宽")
    checks = ["首页直接取景或导入"]
    await click('#tabs a[href="#refs"]')
    await ui_ready(session, """(() => {
      const img=document.querySelector('.reference-library .reference-card img');
      if(!img?.naturalWidth)return false;
      return getComputedStyle(img).objectFit!=='cover' ||
        Math.abs(img.clientWidth/img.clientHeight-img.naturalWidth/img.naturalHeight)<0.04;
    })()""", "图库保留原始画幅")
    await click('.gallery-grid .reference-card')
    await click('[data-go^="timing/"]')
    await shows('[data-act="save"]')
    await ui_ready(session, "!document.querySelector('[data-act=shoot]')", "选时段只显示保存")
    await click('[data-scope="now"]')
    await shows('[data-act="shoot"]')
    await ui_ready(session, "!document.querySelector('[data-act=save]')", "此刻只显示取景")
    await click('[data-act="reference"]')
    await shows('.detail-photo')
    checks.append("从参考选时段、切到此刻并返回")
    await click('[data-go^="follow/"]')
    await shows('.view-stage')
    # Load the bundled demo into the photo picker; never read the phone's photos.
    await session.runtime_evaluate("""(() => {
      const input=document.querySelector('#image-pick');
      fetch('/media/pier.jpg').then(r=>r.blob()).then(blob=>{
        const transfer=new DataTransfer();
        transfer.items.add(new File([blob],'framecue-sample.jpg',{type:'image/jpeg'}));
        input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));
      }).catch(()=>{});return true;
    })()""")
    await shows('canvas.still')
    await ui_ready(session, """(() => {
      const frame=document.querySelector('.view-stage').getBoundingClientRect();
      const alpha=document.querySelector('[data-slider=alpha]').getBoundingClientRect();
      const action=document.querySelector('[data-c=capture]').getBoundingClientRect();
      return frame.width>=innerWidth*.82&&alpha.top>=frame.top&&action.bottom<=innerHeight+1;
    })()""", "取景画幅、叠图和确认按钮在首屏")
    await click('.film-tools > summary')
    await click('[data-film="mono"]')
    await click('[data-c="capture"]')
    await shows('.review [data-c="save"]')
    await click('[data-compare="reference"]')
    await shows('[data-preview="reference"]')
    await click('[data-compare="photo"]')
    await shows('[data-preview="photo"]')
    await click('[data-c="back"]')
    await shows('canvas.still')
    await click('[data-c="back"]')
    await click('[data-back]')
    checks.append("宽幅取景、叠图、黑白试片、成片对照与返回调整")
    await click('#tabs a[href="#album"]')
    await click('[data-kind="plan"]')
    await shows('.journal')
    await click('[data-kind="photo"]')
    await click('#tabs a[href="#home"]')
    await shows('.home-inputs')
    checks.append("作品与计划切换后回到取景")
    size = await session.runtime_evaluate("[innerWidth,innerHeight]", return_by_value=True)
    return checks, size


async def verify():
    from pymobiledevice3.lockdown import create_using_usbmux
    from pymobiledevice3.services.webinspector import WebinspectorService
    from pymobiledevice3.usbmux import list_devices

    devices = [d for d in await list_devices() if d.is_usb]
    if len(devices) != 1:
        raise CheckError("请只连接一台已解锁的 iPhone，然后重试。")
    report("usb-connected")
    print("Apple USB 服务已发现一台设备。", flush=True)
    hosts = {i[4][0] for i in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET)}
    async with await create_using_usbmux(serial=devices[0].serial, connection_type="USB", pair_timeout=25) as device:
        refreshed = False
        for attempt in range(3):
            inspector = WebinspectorService(lockdown=device)
            try:
                await inspector.connect()
                report("inspector-connected")
                match = None
                for _ in range(8):
                    pages = await inspector.get_open_application_pages(timeout=.65)
                    matches = [p for p in pages if is_framecue(p, hosts)]
                    if matches:
                        match = next((p for p in matches if urlsplit(p.page.web_url).path != "/device-check"), matches[0])
                        break
                if match is None:
                    raise CheckError("已接通 USB。未找到本机提供的 FrameCue 页面，请用 Safari 打开之前的局域网地址。")
                session = await inspector.inspector_session(match.application, match.page)
                await session.runtime_enable()
                if urlsplit(match.page.web_url).path == "/device-check":
                    if attempt or not await session.runtime_evaluate(
                        """(() => {const a=document.querySelector('a[href="/"]');if(!a)return false;
                        setTimeout(()=>a.click(),100);return true;})()"""):
                        raise CheckError("当前是自检页，请点「打开 FrameCue」后重试。")
                    await asyncio.sleep(1)
                    continue
                before = await session.runtime_evaluate("document.title")
                if "FrameCue" not in str(before):
                    raise CheckError("页面发生了变化，请回到 FrameCue 后重试。")
                if not refreshed:
                    refreshed = True
                    # Reload the app modules before checking the updated design.
                    await session.runtime_evaluate(
                        "setTimeout(()=>location.replace('/?usb-check='+Date.now()+'#home'),120);true")
                    await asyncio.sleep(1.4)
                    continue
                checks, size = await check_ui(session)
                report("verified", transport="USB", suite="design-v3", checks=checks, viewport=size, route="#home")
                print("新版 FrameCue 真机验收通过，已返回取景页。", flush=True)
                return
            finally:
                await inspector.close()
        raise CheckError("已连接设备，但没有在刷新后读到新版取景页。")


def main():
    try:
        report("checking")
        asyncio.run(asyncio.wait_for(verify(), timeout=100))
    except Exception as error:
        reason = str(error) if isinstance(error, CheckError) else type(error).__name__
        try:
            last = json.loads(REPORT.read_text(encoding="utf-8"))["stage"]
        except (OSError, KeyError, ValueError):
            last = "startup"
        report("failed", lastStage=last, reason=reason)
        print("USB 验证未完成：" + reason, flush=True)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())

