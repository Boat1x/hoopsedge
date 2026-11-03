import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ChatMessage } from "@/components/ChatMessage";

it("renders the payout calculation and legs as Markdown without showing source markers", () => {
  const html = renderToStaticMarkup(createElement(ChatMessage, { content: "Required odds: **100.0 decimal (+9900)**.\n\n- Knicks player only" }));
  expect(html).toContain("<strong>100.0 decimal (+9900)</strong>");
  expect(html).toContain("<li>Knicks player only</li>");
  expect(html).not.toContain("**");
});
it("does not inject raw HTML or load model-supplied image URLs", () => {
  const html = renderToStaticMarkup(createElement(ChatMessage, { content: '<script>alert(1)</script>\n\n![remote](https://example.com/track)' }));
  expect(html).not.toContain("<script"); expect(html).not.toContain("<img");
});
it('renders tables and strips executable link protocols',()=>{
  const html=renderToStaticMarkup(createElement(ChatMessage,{content:'| Market | Chance |\n| --- | --- |\n| Points | Recorded |\n\n[unsafe](javascript:alert%281%29)'}));
  expect(html).toContain('<table>');expect(html).not.toContain('href="javascript:');
});
