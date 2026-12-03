"""Open a captured Relate OPFS directory in a fresh Chromium profile. Start npm start first."""
import argparse
import base64
import os
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
URL = os.environ.get("LOTLINE_URL", "http://127.0.0.1:4186").rstrip("/")
STORE = "lotline-date-review-v1"
ARCHIVE = ROOT / "demo/lotline-review-store.zip"
FILES = {"catalog"} | {f"slot-{i:02}" for i in range(64)}


def totals(page, grams, missing):
    expect(page.locator("#runtime")).to_contain_text("Relate 1.5.0")
    expect(page.locator("#dispatch-summary strong")).to_have_text([f"{grams} g", str(missing), "Unknown"])
    expect(page.locator("#notice-count")).to_contain_text("4 stores")


def capture(browser):
    with browser.new_context(viewport={"width": 1050, "height": 700}) as ctx:
        page = ctx.new_page()
        page.goto(URL + "/?case=review")
        totals(page, 230, 2)
        page.locator("#open-import").click()
        page.locator("#import-file").set_input_files(ROOT / "app/weight-replacement-example.csv")
        page.locator("#import-confirm").click()
        totals(page, 295, 1)
        page.evaluate("window.scrollTo(0,0)")
        page.screenshot(path=str(ROOT / "demo/lotline-gallery.png"))
        page.goto(URL + "/style.css")  # close the worker before reading its files
        contents = page.evaluate("""async name => {
          const root = await navigator.storage.getDirectory();
          const folder = await (await root.getDirectoryHandle('relate')).getDirectoryHandle(name);
          const result = {};
          for await (const [key,handle] of folder.entries()) {
            const bytes = new Uint8Array(await (await handle.getFile()).arrayBuffer());
            result[key] = btoa(Array.from(bytes, b=>String.fromCharCode(b)).join(''));
          }
          return result;
        }""", STORE)
        assert contents.keys() == FILES
        with ZipFile(ARCHIVE, "w", compression=ZIP_DEFLATED) as z:
            for key, data in sorted(contents.items()):
                z.writestr(f"relate/{STORE}/{key}", base64.b64decode(data))


def verify(browser):
    with ZipFile(ARCHIVE) as z:
        assert set(z.namelist()) == {f"relate/{STORE}/{key}" for key in FILES}
        data = {key:base64.b64encode(z.read(f"relate/{STORE}/{key}")).decode() for key in FILES}
    with browser.new_context() as ctx:
        page = ctx.new_page()
        page.goto(URL + "/style.css")
        page.evaluate("""async ([name, files]) => {
          const root = await navigator.storage.getDirectory();
          if (!(await root.keys().next()).done) throw Error('Expected an empty QA profile');
          const relate = await root.getDirectoryHandle('relate',{create:true});
          const folder = await relate.getDirectoryHandle(name,{create:true});
          for (const [key,encoded] of Object.entries(files)) {
            const handle = await folder.getFileHandle(key,{create:true});
            const file = await handle.createWritable();
            await file.write(Uint8Array.from(atob(encoded), c=>c.charCodeAt(0)));
            await file.close();
          }
        }""", [STORE, data])
        page.goto(URL + "/?case=review")
        totals(page, 295, 1)
        expect(page.locator("#dispatch-summary")).to_contain_text("295 g")
        page.reload()
        totals(page, 295, 1)
    print("PASS | 65 archived OPFS files, clean restore and reload | Relate 1.5.0 | 295 g, 1 unknown, 4 stores")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--capture", action="store_true", help="Regenerate the synthetic archive and gallery capture")
    args = parser.parse_args()
    with sync_playwright() as pw, pw.chromium.launch(chromium_sandbox=True) as browser:
        if args.capture: capture(browser)
        verify(browser)
