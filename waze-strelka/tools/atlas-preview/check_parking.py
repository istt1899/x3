"""Offline regression for parking and independent axes on the full Mayak screen."""
from pathlib import Path
import sys
from playwright.sync_api import sync_playwright


def check(engine, url):
    browser = engine.launch()
    page = browser.new_page(offline=True, reduced_motion="reduce", has_touch=True,
                            viewport={"width": 1440, "height": 900})
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.goto(url, wait_until="domcontentloaded")
    page.wait_for_selector("html[data-ready=true]", state="attached", timeout=90000)

    def button(cmd):
        return page.locator(f'[data-command="{cmd}"]')

    def at(name):
        page.wait_for_selector(f'#screen[data-page="{name}"]')

    def move(cmd, fraction):
        slider = button(cmd)
        assert slider.is_enabled(), cmd
        previous = slider.get_attribute("aria-valuetext")
        box = slider.bounding_box()
        page.touchscreen.tap(box["x"] + box["width"] * fraction, box["y"] + box["height"] * .68)
        value = slider.get_attribute("aria-valuetext")
        assert value and value != previous, (cmd, value)
        return value

    phase = page.locator("#phase")
    phase.select_option("park")
    button("atlasCameraOpen").tap()
    at("cameraDetail")
    assert "HUD" in button("atlasAxisTarget").get_attribute("aria-label")
    x = move("atlasAxisx", .23)
    button("atlasAxisTarget").tap()
    assert "Приборы" in button("atlasAxisTarget").get_attribute("aria-label")
    assert button("atlasAxisx").get_attribute("aria-valuetext") != x
    y = move("atlasAxisy", .37)
    button("atlasTogglePreview").tap()
    assert not button("atlasAxisy").is_enabled()
    button("atlasTogglePreview").tap()
    assert button("atlasAxisy").get_attribute("aria-valuetext") == y
    button("atlasAxisTarget").tap()
    assert button("atlasAxisx").get_attribute("aria-valuetext") == x
    scale = move("atlasCameraSlider", .79)
    button("atlasPreviewSave").tap()
    button("atlasCameraClose").tap()
    at("trip")
    button("atlasCameraOpen").tap()
    assert button("atlasCameraSlider").get_attribute("aria-valuetext") == scale
    phase.select_option("approach")
    assert not button("atlasAxisx").is_enabled()
    button("atlasCameraClose").tap()
    phase.select_option("park")
    for cmd in ("quickMap", "quickHud"):
        button(cmd).tap()
        at("calibration")
        page.locator("#back").click()
        at("trip")
    assert not errors, errors
    print("PASS", engine.name, x, y, scale, flush=True)
    browser.close()


if __name__ == "__main__":
    with sync_playwright() as pw:
        for engine in (pw.firefox, pw.chromium):
            check(engine, Path(sys.argv[1]).resolve().as_uri())
