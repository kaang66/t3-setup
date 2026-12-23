import { expect, it } from "vite-plus/test";

import { terminalText } from "./handlers.ts";

it("shows terminal output the way the screen does", () => {
  const history = "$ npm test\r\n\u001b[32mok\u001b[0m 1\r\n10%\r50%\r100%\r\n$ \r\n\r\n";
  expect(terminalText(history, 200)).toBe("$ npm test\nok 1\n100%\n$");
  expect(terminalText(history, 2)).toBe("100%\n$");
  expect(terminalText("a\r\r\n50%\r99%\r", 200)).toBe("a\n99%");
});
