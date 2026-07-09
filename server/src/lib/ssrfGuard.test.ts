import { describe, expect, it } from "vitest";
import { assertUrlAllowed } from "./ssrfGuard.js";
import { ApiError } from "./errors.js";

describe("assertUrlAllowed", () => {
  it.each([
    "http://127.0.0.1/x", // loopback
    "http://10.0.0.5/x", // private 10/8
    "http://192.168.1.1/x", // private 192.168/16
    "http://169.254.169.254/latest/meta-data", // link-local (cloud metadata)
    "http://[::1]/x", // IPv6 loopback
    "file:///etc/passwd", // non-http protocol
  ])("rejects %s", async (url) => {
    await expect(assertUrlAllowed(url)).rejects.toBeInstanceOf(ApiError);
  });

  it("allows the configured Ollama host (loopback exemption) and returns a URL", async () => {
    const url = await assertUrlAllowed("http://localhost:11434/api/chat");
    expect(url).toBeInstanceOf(URL);
    expect(url.host).toBe("localhost:11434");
  });

  it("allows a public IP literal without DNS", async () => {
    const url = await assertUrlAllowed("http://8.8.8.8/");
    expect(url).toBeInstanceOf(URL);
    expect(url.hostname).toBe("8.8.8.8");
  });
});
