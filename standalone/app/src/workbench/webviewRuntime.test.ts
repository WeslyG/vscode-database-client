import { describe, expect, it } from "vitest";
import { createWebviewRuntimeScript, prepareConnectionRows, prepareWebviewHtml } from "./webviewRuntime";

describe("webviewRuntime", () => {
  it("injects acquireVsCodeApi before page scripts", async () => {
    const html = await prepareWebviewHtml(
      "panel-1",
      "<html><head></head><body><script src=\"app.js\"></script></body></html>",
      async () => {
        throw new Error("resource should not be read");
      }
    );

    expect(html.indexOf("window.acquireVsCodeApi")).toBeLessThan(html.indexOf("<script src=\"app.js\""));
  });

  it("replaces standalone resource URLs with data URLs", async () => {
    const html = await prepareWebviewHtml(
      "panel-1",
      "<link href=\"standalone-resource://panel-1/YXBwLmNzcw\"><script src=\"standalone-resource://panel-1/YXBwLmpz\"></script>",
      async (uri) => ({
        uri,
        mimeType: uri.endsWith("YXBwLmNzcw") ? "text/css" : "text/javascript",
        base64: uri.endsWith("YXBwLmNzcw") ? "Ym9keXt9" : "Y29uc29sZS5sb2coMSk="
      })
    );

    expect(html).toContain("href=\"data:text/css;base64,Ym9keXt9\"");
    expect(html).toContain("src=\"data:text/javascript;base64,Y29uc29sZS5sb2coMSk=\"");
  });

  it("creates a runtime script scoped to the panel id", () => {
    expect(createWebviewRuntimeScript("panel-1")).toContain("panelId: \"panel-1\"");
  });

  it.each(["rows", "children"])("loads local icons once per %s message and preserves other data", async type => {
    const iconSrc = "standalone-resource://panel-1/aWNvbg";
    const message = { type, uid: "root", rows: [{ iconSrc }, { iconSrc }, { icon: "folder" }] };
    const reads: string[] = [];
    const result = await prepareConnectionRows(message, async uri => {
      reads.push(uri);
      return { uri, mimeType: "image/svg+xml", base64: "PHN2Zy8+" };
    });
    const icon = { iconSrc: "data:image/svg+xml;base64,PHN2Zy8+" };
    expect(result).toEqual({ ...message, rows: [icon, icon, { icon: "folder" }] });
    expect(reads).toEqual([iconSrc]);
    expect(message.rows[0].iconSrc).toBe(iconSrc);
  });

  it("keeps rows without exposing denied resources or non-image content", async () => {
    const rows = ["denied", "script"].map(name => ({ name, iconSrc: "standalone-resource://panel-1/" + name }));
    const result = await prepareConnectionRows({ type: "rows", rows }, async uri => {
      if (uri.endsWith("denied")) throw new Error("Outside root");
      return { uri, mimeType: "text/javascript", base64: "AA==" };
    });
    expect(result).toEqual({ type: "rows", rows: [{ name: "denied" }, { name: "script" }] });
  });
});
